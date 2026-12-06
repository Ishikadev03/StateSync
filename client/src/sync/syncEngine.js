import { apiRequest } from '../utils/api.js';
import { extractSnapshot, useAppStore } from '../store/useAppStore.js';
import {
  loadBaseSnapshot,
  saveBaseSnapshot,
  saveLocalSnapshot,
} from './persistence.js';
import { clearOutbox, enqueueOutbox, flushOutbox, getOutbox } from './outbox.js';
import { applyConflictResolutions, deepEqual, mergeSnapshots } from '../utils/merge.js';

const MAX_MERGE_RETRIES = 2;

export function snapshotContentHash(snap) {
  if (!snap) return '';
  const { version: _v, updatedAt: _u, ...rest } = snap;
  return JSON.stringify(rest);
}

export function isNetworkError(err) {
  return typeof err?.status !== 'number';
}

export function areSnapshotsContentEquivalent(a, b) {
  if (!a || !b) return false;
  const normalize = (s) => ({
    title: s.document?.title || '',
    template: s.document?.template || 'blank',
    widgets: (s.document?.widgets || []).map((w) => ({
      id: w.id,
      type: w.type,
      title: w.title,
      config: w.config || {},
      position: w.position ?? 0,
    })),
    workflow: s.workflow || { step: 1, completedSteps: [] },
    tempCalc: s.tempCalc || { inputs: [], op: 'sum', result: null },
  });
  return deepEqual(normalize(a), normalize(b));
}

export async function pushSnapshotToServer(snapshot, baseVersion) {
  return apiRequest('/api/state', {
    method: 'POST',
    body: JSON.stringify({ snapshot, baseVersion }),
  });
}

export async function pullLatestFromServer(docId) {
  return apiRequest(`/api/state/latest?docId=${encodeURIComponent(docId)}`);
}

export async function pingServerHealth() {
  return apiRequest('/api/health');
}

/**
 * Resolves conflicts using the user's choices ('mine' | 'theirs' | 'both'),
 * pushes the merged snapshot with serverSnapshot.version as baseVersion,
 * clears the outbox, and updates base + local snapshots.
 */
export async function resolveAndPushConflict(userId, docId, choices) {
  const store = useAppStore.getState();
  const conflictState = store.conflictState;
  if (!conflictState) {
    store.addSyncLog('error', 'Cannot resolve: no active conflict state');
    throw new Error('No active conflict state to resolve');
  }

  const { serverSnapshot, mergeResult } = conflictState;
  const choiceSummary = Object.entries(choices || {})
    .map(([id, c]) => `${id.slice(0, 8)}:${c}`)
    .join(', ');
  store.addSyncLog('syncing', `Applying conflict resolution (${choiceSummary || 'default'})...`);
  store.setSyncState({ syncStatus: 'syncing', syncError: null });

  let activeServerSnap = serverSnapshot;

  try {
    try {
      const latestRes = await pullLatestFromServer(docId);
      if (latestRes?.snapshot && typeof latestRes.snapshot.version === 'number') {
        if (latestRes.snapshot.version !== activeServerSnap?.version) {
          useAppStore
            .getState()
            .addSyncLog(
              'syncing',
              `Server is at v${latestRes.snapshot.version} (was v${activeServerSnap?.version ?? '?'})`
            );
        }
        activeServerSnap = latestRes.snapshot;
      }
    } catch {
      // Fall back to conflictState.serverSnapshot if /latest is unreachable
    }

    const targetVersion = activeServerSnap?.version ?? 0;
    const buildResolved = (ver) => {
      const snap = applyConflictResolutions({
        mergedSnapshot: mergeResult.mergedSnapshot,
        conflicts: mergeResult.conflicts,
        resolutions: choices,
        serverVersion: ver,
      });
      return {
        ...snap,
        userId: snap.userId || userId,
        docId: snap.docId || docId,
      };
    };

    let resolved = buildResolved(targetVersion);
    let res;

    try {
      res = await pushSnapshotToServer(resolved, targetVersion);
    } catch (pushErr) {
      if (pushErr?.status === 409) {
        let retryServerSnap = pushErr.data?.serverSnapshot || null;
        if (!retryServerSnap) {
          const latestRetry = await pullLatestFromServer(docId).catch(() => null);
          retryServerSnap = latestRetry?.snapshot || null;
        }
        if (!retryServerSnap || typeof retryServerSnap.version !== 'number') {
          throw new Error('Server returned 409 conflict without a valid server snapshot');
        }
        activeServerSnap = retryServerSnap;
        useAppStore
          .getState()
          .addSyncLog(
            'conflict',
            `409 on resolved push (base v${targetVersion}) — retrying with server v${retryServerSnap.version}`
          );
        resolved = buildResolved(retryServerSnap.version);
        res = await pushSnapshotToServer(resolved, retryServerSnap.version);
      } else {
        throw pushErr;
      }
    }

    const finalSnapshot = res.snapshot || { ...resolved, version: res.version };
    await clearOutbox(userId, docId);
    await saveBaseSnapshot(userId, docId, finalSnapshot);
    await saveLocalSnapshot(finalSnapshot);

    useAppStore
      .getState()
      .hydrateSnapshot(
        finalSnapshot,
        `Conflicts resolved & synced → v${res.version}`
      );
    useAppStore.getState().setSyncState({
      syncStatus: 'synced',
      syncError: null,
      outboxCount: 0,
      lastSyncedAt: new Date().toISOString(),
      lastSyncedHash: snapshotContentHash(finalSnapshot),
      conflictServerSnapshot: null,
      conflictState: null,
    });
    useAppStore
      .getState()
      .addSyncLog('merged', `Resolved conflicts & pushed v${res.version}`);

    return finalSnapshot;
  } catch (err) {
    const errMsg = err?.message || 'Failed to push resolved state';
    useAppStore.getState().setSyncState({
      syncStatus: 'conflict',
      syncError: errMsg,
      conflictServerSnapshot: activeServerSnap,
      conflictState: {
        ...conflictState,
        serverSnapshot: activeServerSnap,
      },
    });
    useAppStore.getState().addSyncLog('error', `Resolution failed: ${errMsg}`);
    throw err;
  }
}

/**
 * Starts the Phase 3-6 sync lifecycle for the active editor document:
 * - Online/offline detection (window events + /api/health ping + simulateOffline)
 * - Single-flight lock around flush/push/conflict operations
 * - Bounded 409 merge retries (max 2 retries = 3 POSTs total per flush)
 * - Distinguishes network errors (Offline) from HTTP 4xx/5xx/409 errors (Conflict / Sync error)
 */
export function startSyncEngine({ userId, docId, onRemoteSnapshot }) {
  let pushTimer = null;
  let healthTimer = null;
  let pullTimer = null;
  let disposed = false;
  let activeSyncPromise = null;
  let isCurrentlyOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  useAppStore.getState().setSyncState({
    lastSyncedHash: snapshotContentHash(extractSnapshot(useAppStore.getState())),
    syncError: null,
  });

  function isNetworkBlocked() {
    const { simulateOffline } = useAppStore.getState();
    const browserOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    return simulateOffline || browserOffline || !isCurrentlyOnline;
  }

  function runSingleFlight(fn) {
    if (activeSyncPromise) return activeSyncPromise;
    activeSyncPromise = Promise.resolve()
      .then(fn)
      .finally(() => {
        activeSyncPromise = null;
      });
    return activeSyncPromise;
  }

  async function refreshOutboxCount() {
    const queue = await getOutbox(userId, docId);
    if (!disposed) {
      useAppStore.getState().setSyncState({ outboxCount: queue.length });
    }
    return queue.length;
  }

  async function applyAlreadySyncedServerState(serverSnapshot, logMsg) {
    await clearOutbox(userId, docId);
    await saveBaseSnapshot(userId, docId, serverSnapshot);
    await saveLocalSnapshot(serverSnapshot);

    useAppStore
      .getState()
      .hydrateSnapshot(
        serverSnapshot,
        `Synced with server v${serverSnapshot.version}`
      );
    useAppStore.getState().setSyncState({
      syncStatus: 'synced',
      syncError: null,
      outboxCount: 0,
      lastSyncedAt: new Date().toISOString(),
      lastSyncedHash: snapshotContentHash(serverSnapshot),
      conflictServerSnapshot: null,
      conflictState: null,
    });
    useAppStore.getState().addSyncLog('synced', logMsg);
  }

  async function handleConflictWithCap(initialServerSnap, localOverride = null) {
    let currentServerSnap = initialServerSnap;
    const originalLocal = localOverride || extractSnapshot(useAppStore.getState());

    for (let attempt = 1; attempt <= MAX_MERGE_RETRIES; attempt += 1) {
      if (disposed) return;

      if (!currentServerSnap) {
        try {
          const latestRes = await pullLatestFromServer(docId);
          currentServerSnap = latestRes?.snapshot || null;
        } catch (pullErr) {
          if (isNetworkError(pullErr)) {
            isCurrentlyOnline = false;
            useAppStore.getState().setSyncState({ syncStatus: 'offline' });
            useAppStore
              .getState()
              .addSyncLog('offline', 'Network lost while fetching latest state');
          } else {
            useAppStore.getState().setSyncState({
              syncStatus: 'error',
              syncError: pullErr?.message || 'Failed to fetch latest server state',
            });
            useAppStore
              .getState()
              .addSyncLog('error', `Sync error: ${pullErr?.message || 'Fetch failed'}`);
          }
          return;
        }
      }

      if (!currentServerSnap || disposed) return;

      useAppStore
        .getState()
        .addSyncLog(
          'conflict',
          `Conflict detected vs server v${currentServerSnap.version} (merge attempt ${attempt}/${MAX_MERGE_RETRIES})`
        );

      const storedBase = await loadBaseSnapshot(userId, docId);
      const base = storedBase || {
        ...currentServerSnap,
        document: { ...currentServerSnap.document, widgets: [] },
      };

      const mergeResult = mergeSnapshots({
        base,
        local: originalLocal,
        server: currentServerSnap,
      });

      if (mergeResult.hasConflicts) {
        useAppStore.getState().setSyncState({
          syncStatus: 'conflict',
          syncError: null,
          conflictServerSnapshot: currentServerSnap,
          conflictState: {
            serverSnapshot: currentServerSnap,
            baseSnapshot: base,
            mergeResult,
          },
        });
        useAppStore
          .getState()
          .addSyncLog(
            'conflict',
            `Needs resolution: ${mergeResult.conflicts.length} conflicting widget(s)`
          );
        return;
      }

      // If merged result is identical to serverSnapshot, drop outbox without pushing
      if (areSnapshotsContentEquivalent(mergeResult.mergedSnapshot, currentServerSnap)) {
        await applyAlreadySyncedServerState(
          currentServerSnap,
          `Merged result matches server v${currentServerSnap.version} — dropped outbox`
        );
        return;
      }

      // Push merged snapshot with baseVersion = currentServerSnap.version
      useAppStore.getState().setSyncState({ syncStatus: 'syncing', syncError: null });
      try {
        const res = await pushSnapshotToServer(
          mergeResult.mergedSnapshot,
          currentServerSnap.version
        );
        if (disposed) return;

        const finalSnap = res.snapshot || {
          ...mergeResult.mergedSnapshot,
          version: res.version,
        };
        await clearOutbox(userId, docId);
        await saveBaseSnapshot(userId, docId, finalSnap);
        await saveLocalSnapshot(finalSnap);

        useAppStore
          .getState()
          .hydrateSnapshot(
            finalSnap,
            `Auto-merged ${mergeResult.autoMergedCount} non-conflicting change(s) → v${res.version}`
          );
        useAppStore.getState().setSyncState({
          syncStatus: 'synced',
          syncError: null,
          outboxCount: 0,
          lastSyncedAt: new Date().toISOString(),
          lastSyncedHash: snapshotContentHash(finalSnap),
          conflictServerSnapshot: null,
          conflictState: null,
        });
        useAppStore
          .getState()
          .addSyncLog('merged', `Auto-merged offline changes → v${res.version}`);
        return;
      } catch (err) {
        if (disposed) return;

        if (err?.status === 409) {
          currentServerSnap = err.data?.serverSnapshot || null;

          if (attempt === MAX_MERGE_RETRIES) {
            const msg = `Sync paused after ${MAX_MERGE_RETRIES} retries: server kept returning 409 Conflict${
              currentServerSnap?.version ? ` (v${currentServerSnap.version})` : ''
            }. Click Retry to sync again.`;
            useAppStore.getState().setSyncState({
              syncStatus: 'error',
              syncError: msg,
              lastSyncedHash: snapshotContentHash(extractSnapshot(useAppStore.getState())),
            });
            useAppStore
              .getState()
              .addSyncLog('error', 'Stopped after 3 attempts (repeated 409 Conflict) — click Retry');
            return;
          }
          continue;
        }

        if (isNetworkError(err)) {
          isCurrentlyOnline = false;
          useAppStore.getState().setSyncState({ syncStatus: 'offline' });
          useAppStore
            .getState()
            .addSyncLog('offline', 'Network error during auto-merge — kept in outbox');
        } else {
          const msg = err?.message || `Server error (${err?.status || 'unknown'})`;
          useAppStore.getState().setSyncState({
            syncStatus: 'error',
            syncError: msg,
          });
          useAppStore.getState().addSyncLog('error', `Sync error: ${msg}`);
        }
        return;
      }
    }
  }

  async function runReconnectFlush() {
    const store = useAppStore.getState();
    if (store.syncStatus === 'conflict' || store.syncStatus === 'error') return;
    if (store.permissions.role === 'viewer') {
      await pullLatestCore('reconnect');
      return;
    }

    const queue = await getOutbox(userId, docId);
    if (queue.length === 0) {
      await pullLatestCore('reconnect');
      return;
    }

    store.setSyncState({ syncStatus: 'syncing', syncError: null });
    store.addSyncLog('syncing', `Flushing queued snapshot (${queue.length} entry)...`);

    const result = await flushOutbox(
      userId,
      docId,
      pushSnapshotToServer,
      useAppStore.getState().version,
      ({ version, remainingCount }) => {
        useAppStore.getState().setServerVersion(version);
        useAppStore.getState().setSyncState({ outboxCount: remainingCount });
      }
    );

    if (disposed) return;

    if (result.status === 'synced') {
      const finalSnap = result.snapshot || extractSnapshot(useAppStore.getState());
      await saveBaseSnapshot(userId, docId, finalSnap);
      await saveLocalSnapshot(finalSnap);
      useAppStore.getState().setSyncState({
        syncStatus: 'synced',
        syncError: null,
        outboxCount: 0,
        lastSyncedAt: new Date().toISOString(),
        lastSyncedHash: snapshotContentHash(finalSnap),
      });
      useAppStore
        .getState()
        .addSyncLog('pushed', `Flushed offline snapshot → v${result.latestVersion}`);
      await pullLatestCore('post-flush');
    } else if (result.status === 'conflict') {
      await handleConflictWithCap(result.serverSnapshot, result.queuedSnapshot);
    } else if (result.status === 'error') {
      if (isNetworkError(result.error)) {
        isCurrentlyOnline = false;
        useAppStore.getState().setSyncState({ syncStatus: 'offline' });
        useAppStore
          .getState()
          .addSyncLog('offline', 'Outbox flush paused — connection unavailable');
      } else {
        const msg =
          result.error?.message || `Server error (${result.error?.status || 'unknown'})`;
        useAppStore.getState().setSyncState({
          syncStatus: 'error',
          syncError: msg,
        });
        useAppStore.getState().addSyncLog('error', `Outbox sync error: ${msg}`);
      }
    }
  }

  function handleReconnect() {
    if (disposed || isNetworkBlocked()) return Promise.resolve();
    const { syncStatus } = useAppStore.getState();
    if (syncStatus === 'conflict' || syncStatus === 'error') return Promise.resolve();
    return runSingleFlight(runReconnectFlush);
  }

  async function pullLatestCore(reason = 'poll') {
    if (disposed || isNetworkBlocked()) return;
    const store = useAppStore.getState();
    if (store.syncStatus === 'conflict' || store.syncStatus === 'error') return;

    try {
      const res = await pullLatestFromServer(docId);
      if (disposed) return;

      const serverSnap = res?.snapshot;
      const current = useAppStore.getState();
      if (current.syncStatus === 'conflict' || current.syncStatus === 'error') return;

      const queue = await getOutbox(userId, docId);

      if (!serverSnap) {
        if (current.syncStatus !== 'synced') {
          current.setSyncState({ syncStatus: 'online', syncError: null });
        }
        return;
      }

      if (serverSnap.version > current.version) {
        const currentHash = snapshotContentHash(extractSnapshot(current));
        const hasLocalPending = queue.length > 0 || currentHash !== current.lastSyncedHash;

        if (hasLocalPending && current.permissions.role === 'editor') {
          await handleConflictWithCap(serverSnap, queue[queue.length - 1]?.snapshot || null);
        } else {
          if (onRemoteSnapshot) {
            onRemoteSnapshot(serverSnap, reason);
          } else {
            current.hydrateSnapshot(serverSnap, null);
          }
          const updatedSnap = extractSnapshot(useAppStore.getState());
          await saveBaseSnapshot(userId, docId, updatedSnap);
          await saveLocalSnapshot(updatedSnap);
          useAppStore.getState().setSyncState({
            syncStatus: 'synced',
            syncError: null,
            lastSyncedAt: new Date().toISOString(),
            lastSyncedHash: snapshotContentHash(updatedSnap),
          });
          useAppStore
            .getState()
            .addSyncLog('pulled', `Pulled v${serverSnap.version} (${reason})`);
        }
      } else if (current.syncStatus === 'offline' || current.syncStatus === 'syncing') {
        current.setSyncState({ syncStatus: 'online', syncError: null });
      }
    } catch (err) {
      if (!disposed) {
        if (isNetworkError(err)) {
          isCurrentlyOnline = false;
          useAppStore.getState().setSyncState({ syncStatus: 'offline' });
        } else {
          const msg = err?.message || `Pull failed (${err?.status || 'error'})`;
          useAppStore.getState().setSyncState({
            syncStatus: 'error',
            syncError: msg,
          });
          useAppStore.getState().addSyncLog('error', `Pull error: ${msg}`);
        }
      }
    }
  }

  function pullLatest(reason = 'poll') {
    if (disposed || isNetworkBlocked() || activeSyncPromise) return Promise.resolve();
    const { syncStatus } = useAppStore.getState();
    if (syncStatus === 'conflict' || syncStatus === 'error') return Promise.resolve();
    return runSingleFlight(() => pullLatestCore(reason));
  }

  async function pushCurrentSnapshotCore() {
    if (disposed) return;
    const store = useAppStore.getState();
    if (!store.isHydrated || store.permissions.role === 'viewer') return;
    if (store.syncStatus === 'conflict' || store.syncStatus === 'error') return;

    const snap = extractSnapshot(store);
    const currentHash = snapshotContentHash(snap);
    if (currentHash === store.lastSyncedHash) return;

    if (isNetworkBlocked()) {
      const updatedQueue = await enqueueOutbox(userId, docId, snap);
      useAppStore.getState().setSyncState({
        syncStatus: 'offline',
        outboxCount: updatedQueue.length,
        lastSyncedHash: currentHash,
      });
      useAppStore
        .getState()
        .addSyncLog('queued', 'Saved latest snapshot in offline outbox');
      return;
    }

    const existingQueue = await getOutbox(userId, docId);
    if (existingQueue.length > 0) {
      const collapsed = await enqueueOutbox(userId, docId, snap);
      useAppStore.getState().setSyncState({
        outboxCount: collapsed.length,
        lastSyncedHash: currentHash,
      });
      await runReconnectFlush();
      return;
    }

    store.setSyncState({ syncStatus: 'syncing', syncError: null });
    try {
      const res = await pushSnapshotToServer(snap, store.version);
      if (disposed) return;

      const savedSnap = res.snapshot || { ...snap, version: res.version };
      useAppStore.getState().setServerVersion(res.version);
      useAppStore.getState().setSyncState({
        syncStatus: 'synced',
        syncError: null,
        lastSyncedHash: snapshotContentHash(savedSnap),
      });
      await saveBaseSnapshot(userId, docId, savedSnap);
      await saveLocalSnapshot(extractSnapshot(useAppStore.getState()));
      useAppStore.getState().addSyncLog('pushed', `Synced snapshot → v${res.version}`);
    } catch (err) {
      if (disposed) return;
      if (err?.status === 409) {
        await handleConflictWithCap(err.data?.serverSnapshot, snap);
      } else if (isNetworkError(err)) {
        isCurrentlyOnline = false;
        const updatedQueue = await enqueueOutbox(userId, docId, snap);
        useAppStore.getState().setSyncState({
          syncStatus: 'offline',
          outboxCount: updatedQueue.length,
          lastSyncedHash: currentHash,
        });
        useAppStore
          .getState()
          .addSyncLog('queued', 'Network error — saved snapshot in offline outbox');
      } else {
        const msg = err?.message || `Server error (${err?.status || 'unknown'})`;
        useAppStore.getState().setSyncState({
          syncStatus: 'error',
          syncError: msg,
        });
        useAppStore.getState().addSyncLog('error', `Sync error: ${msg}`);
      }
    }
  }

  function pushCurrentSnapshot() {
    if (disposed) return Promise.resolve();
    const store = useAppStore.getState();
    if (!store.isHydrated || store.permissions.role === 'viewer') return Promise.resolve();
    if (store.syncStatus === 'conflict' || store.syncStatus === 'error') {
      return Promise.resolve();
    }

    // Always enqueue immediately when offline without waiting on network locks
    if (isNetworkBlocked()) {
      const snap = extractSnapshot(store);
      const currentHash = snapshotContentHash(snap);
      if (currentHash === store.lastSyncedHash) return Promise.resolve();
      return enqueueOutbox(userId, docId, snap).then((updatedQueue) => {
        if (!disposed) {
          useAppStore.getState().setSyncState({
            syncStatus: 'offline',
            outboxCount: updatedQueue.length,
            lastSyncedHash: currentHash,
          });
          useAppStore
            .getState()
            .addSyncLog('queued', 'Saved latest snapshot in offline outbox');
        }
      });
    }

    if (activeSyncPromise) return activeSyncPromise;
    return runSingleFlight(pushCurrentSnapshotCore);
  }

  async function retrySync() {
    if (disposed) return;
    if (isNetworkBlocked()) {
      await checkHealth();
      if (isNetworkBlocked()) return;
    }

    const store = useAppStore.getState();
    store.setSyncState({ syncStatus: 'online', syncError: null });
    store.addSyncLog('syncing', 'Manual retry initiated...');

    const snap = extractSnapshot(store);
    const queue = await getOutbox(userId, docId);
    if (queue.length === 0 && snapshotContentHash(snap) !== store.lastSyncedHash) {
      await enqueueOutbox(userId, docId, snap);
      await refreshOutboxCount();
    }

    return runSingleFlight(runReconnectFlush);
  }

  async function checkHealth() {
    if (disposed) return;
    const { simulateOffline, syncStatus } = useAppStore.getState();
    const browserOffline = typeof navigator !== 'undefined' && !navigator.onLine;

    if (simulateOffline || browserOffline) {
      if (isCurrentlyOnline || syncStatus !== 'offline') {
        isCurrentlyOnline = false;
        useAppStore.getState().setSyncState({ syncStatus: 'offline' });
      }
      return;
    }

    try {
      await pingServerHealth();
      if (disposed) return;
      const currentStatus = useAppStore.getState().syncStatus;
      const wasOffline = !isCurrentlyOnline || currentStatus === 'offline';
      isCurrentlyOnline = true;
      if (wasOffline) {
        useAppStore.getState().addSyncLog('online', 'Connection restored');
        if (currentStatus !== 'conflict' && currentStatus !== 'error') {
          useAppStore.getState().setSyncState({ syncStatus: 'online', syncError: null });
          await handleReconnect();
        }
      }
    } catch {
      if (!disposed) {
        if (isCurrentlyOnline) {
          useAppStore.getState().addSyncLog('offline', 'Health ping failed — offline mode');
        }
        isCurrentlyOnline = false;
        useAppStore.getState().setSyncState({ syncStatus: 'offline' });
      }
    }
  }

  let prevSimOffline = useAppStore.getState().simulateOffline;
  const unsubscribe = useAppStore.subscribe((state) => {
    if (disposed || !state.isHydrated) return;

    if (state.simulateOffline !== prevSimOffline) {
      prevSimOffline = state.simulateOffline;
      if (state.simulateOffline) {
        isCurrentlyOnline = false;
        state.setSyncState({ syncStatus: 'offline' });
        state.addSyncLog('offline', 'Simulated offline mode enabled');
      } else {
        checkHealth();
      }
      return;
    }

    if (state.permissions.role === 'viewer') return;
    if (state.syncStatus === 'conflict' || state.syncStatus === 'error') return;

    const hash = snapshotContentHash(extractSnapshot(state));
    if (hash === state.lastSyncedHash) return;

    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushTimer = null;
      pushCurrentSnapshot();
    }, 600);
  });

  const onWindowOnline = () => checkHealth();
  const onWindowOffline = () => {
    isCurrentlyOnline = false;
    useAppStore.getState().setSyncState({ syncStatus: 'offline' });
    useAppStore.getState().addSyncLog('offline', 'Browser went offline');
  };
  const onFocus = () => {
    if (!isNetworkBlocked()) pullLatest('focus');
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible' && !isNetworkBlocked()) {
      pullLatest('tab-visible');
    }
  };

  window.addEventListener('online', onWindowOnline);
  window.addEventListener('offline', onWindowOffline);
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);

  refreshOutboxCount().then(() => {
    if (!isNetworkBlocked()) {
      handleReconnect().then(() => pullLatest('initial'));
    } else {
      useAppStore.getState().setSyncState({ syncStatus: 'offline' });
    }
  });

  healthTimer = setInterval(checkHealth, 6000);
  pullTimer = setInterval(() => {
    if (!isNetworkBlocked()) pullLatest('poll');
  }, 8000);

  const stop = () => {
    disposed = true;
    if (pushTimer) clearTimeout(pushTimer);
    if (healthTimer) clearInterval(healthTimer);
    if (pullTimer) clearInterval(pullTimer);
    unsubscribe();
    window.removeEventListener('online', onWindowOnline);
    window.removeEventListener('offline', onWindowOffline);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  stop.flushNow = () => handleReconnect();
  stop.pushNow = () => pushCurrentSnapshot();
  stop.retryNow = () => retrySync();

  return stop;
}
