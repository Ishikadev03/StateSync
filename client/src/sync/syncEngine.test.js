import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createInitialSnapshot,
  extractSnapshot,
  useAppStore,
} from '../store/useAppStore.js';
import {
  clearBaseSnapshot,
  clearLocalSnapshot,
  loadBaseSnapshot,
  saveBaseSnapshot,
} from './persistence.js';
import { clearOutbox, enqueueOutbox, getOutbox } from './outbox.js';
import { resolveAndPushConflict, startSyncEngine } from './syncEngine.js';

const USER_ID = 'user-sync-1';
const DOC_ID = 'doc-sync-1';

function makeWidget(id, title, type = 'bar', version = 1) {
  return {
    id,
    type,
    title,
    config: { datasetKey: 'revenue', color: '#6366f1' },
    position: 0,
    widgetVersion: version,
    updatedAt: '2026-12-05T10:00:00.000Z',
  };
}

function createMockServer(initialSnapshot) {
  let serverVersion = initialSnapshot.version;
  let serverSnapshot = structuredClone(initialSnapshot);
  const postCalls = [];

  const fetchMock = vi.fn(async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();

    if (String(url).includes('/api/health')) {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (String(url).includes('/api/state/latest')) {
      return new Response(
        JSON.stringify({ snapshot: serverSnapshot, version: serverVersion }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (String(url).includes('/api/state') && method === 'POST') {
      const body = JSON.parse(options.body);
      postCalls.push({
        baseVersion: body.baseVersion,
        snapshot: body.snapshot,
      });

      if (body.baseVersion !== serverVersion) {
        return new Response(
          JSON.stringify({
            error: 'Version conflict',
            serverSnapshot,
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      }

      serverVersion += 1;
      serverSnapshot = {
        ...body.snapshot,
        version: serverVersion,
        updatedAt: new Date().toISOString(),
      };

      return new Response(
        JSON.stringify({ version: serverVersion, snapshot: serverSnapshot }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({}), { status: 200 });
  });

  return {
    fetchMock,
    postCalls,
    advanceOnServer: (mutator) => {
      serverVersion += 1;
      serverSnapshot = mutator(structuredClone(serverSnapshot), serverVersion);
      serverSnapshot.version = serverVersion;
    },
    getServerState: () => ({ serverVersion, serverSnapshot }),
  };
}

describe('Sync Engine Reconnect, Outbox Collapse & Conflict Resolution', () => {
  let stopEngine = null;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    await clearOutbox(USER_ID, DOC_ID);
    await clearBaseSnapshot(USER_ID, DOC_ID);
    await clearLocalSnapshot(USER_ID, DOC_ID);
    useAppStore.setState({
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      isHydrated: false,
      syncStatus: 'online',
      simulateOffline: false,
      outboxCount: 0,
      syncError: null,
      conflictServerSnapshot: null,
      conflictState: null,
      syncLog: [],
      lastSyncedHash: '',
    });
  });

  afterEach(() => {
    if (stopEngine) {
      stopEngine();
      stopEngine = null;
    }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('detects conflict on reconnect after multiple offline edits to widget A while server advances twice, then drains outbox and pushes with server latest version on resolution', async () => {
    const widgetA = makeWidget('widget-a', 'Initial Widget A', 'bar', 1);
    const v1 = {
      ...createInitialSnapshot({
        userId: USER_ID,
        docId: DOC_ID,
        title: 'Sync Test Dash',
        template: 'sales',
        role: 'editor',
      }),
      version: 1,
      workflow: { step: 2, completedSteps: [1] },
      ui: { selectedWidgetId: 'widget-a', route: `/editor/${DOC_ID}`, scrollY: 0, openPanels: [] },
      document: {
        title: 'Sync Test Dash',
        template: 'sales',
        widgets: [widgetA],
      },
    };

    const server = createMockServer(v1);
    globalThis.fetch = server.fetchMock;

    await saveBaseSnapshot(USER_ID, DOC_ID, v1);
    useAppStore.getState().hydrateSnapshot(v1);

    stopEngine = startSyncEngine({ userId: USER_ID, docId: DOC_ID });
    // Wait for initial sync startup microtasks
    await new Promise((r) => setTimeout(r, 30));

    // 1. Go offline
    useAppStore.getState().toggleSimulateOffline();
    expect(useAppStore.getState().syncStatus).toBe('offline');

    // 2. Edit widget A offline several times, queuing into outbox each time
    for (const title of ['Offline Edit 1', 'Offline Edit 2', 'Offline Edit 3']) {
      useAppStore.getState().updateWidget('widget-a', { title });
      await stopEngine.pushNow();
    }

    // Outbox collapsed to a single entry containing the newest snapshot
    const queuedWhileOffline = await getOutbox(USER_ID, DOC_ID);
    expect(queuedWhileOffline).toHaveLength(1);
    expect(queuedWhileOffline[0].snapshot.document.widgets[0].title).toBe('Offline Edit 3');
    expect(useAppStore.getState().outboxCount).toBe(1);

    // 3. Server advances twice from another device (v1 -> v2 -> v3) editing widget A differently
    server.advanceOnServer((snap, ver) => ({
      ...snap,
      deviceId: 'device-b',
      deviceName: 'Safari on macOS',
      document: {
        ...snap.document,
        widgets: [makeWidget('widget-a', 'Device B Intermediate', 'bar', ver)],
      },
    }));
    server.advanceOnServer((snap, ver) => ({
      ...snap,
      deviceId: 'device-b',
      deviceName: 'Safari on macOS',
      document: {
        ...snap.document,
        widgets: [makeWidget('widget-a', 'Device B Final v3', 'bar', ver)],
      },
    }));

    // 4. Reconnect (toggle Simulate offline OFF) -> triggers health check & flush
    useAppStore.getState().toggleSimulateOffline();
    await new Promise((r) => setTimeout(r, 80));

    // Verify conflict was detected and surfaced (no infinite flush loop!)
    const conflictState = useAppStore.getState();
    expect(conflictState.syncStatus).toBe('conflict');
    expect(conflictState.conflictState).not.toBeNull();
    expect(conflictState.conflictState.serverSnapshot.version).toBe(3);
    expect(conflictState.conflictState.mergeResult.conflicts).toHaveLength(1);
    expect(conflictState.conflictState.mergeResult.conflicts[0].mine.title).toBe('Offline Edit 3');
    expect(conflictState.conflictState.mergeResult.conflicts[0].theirs.title).toBe(
      'Device B Final v3'
    );
    expect(conflictState.syncLog.some((l) => l.type === 'conflict')).toBe(true);

    // 5. Resolve conflict via Keep mine
    const resolved = await resolveAndPushConflict(USER_ID, DOC_ID, {
      'widget-a': 'mine',
    });

    // Assert: push used server's latest version (3), server incremented to 4, outbox is empty
    const lastPost = server.postCalls[server.postCalls.length - 1];
    expect(lastPost.baseVersion).toBe(3);
    expect(resolved.version).toBe(4);
    expect(resolved.document.widgets[0].title).toBe('Offline Edit 3');

    const finalOutbox = await getOutbox(USER_ID, DOC_ID);
    expect(finalOutbox).toHaveLength(0);

    const after = useAppStore.getState();
    expect(after.syncStatus).toBe('synced');
    expect(after.outboxCount).toBe(0);
    expect(after.conflictState).toBeNull();
    expect(after.syncLog.some((l) => l.type === 'merged')).toBe(true);

    const savedBase = await loadBaseSnapshot(USER_ID, DOC_ID);
    expect(savedBase.version).toBe(4);
  });

  it('auto-merges non-conflicting offline edits on 409 without opening modal and drains outbox', async () => {
    const wA = makeWidget('widget-a', 'Base A', 'bar', 1);
    const wB = { ...makeWidget('widget-b', 'Base B', 'line', 1), position: 1 };
    const v1 = {
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      version: 1,
      document: { title: 'Auto Merge Dash', template: 'sales', widgets: [wA, wB] },
    };

    const server = createMockServer(v1);
    globalThis.fetch = server.fetchMock;

    await saveBaseSnapshot(USER_ID, DOC_ID, v1);
    useAppStore.getState().hydrateSnapshot(v1);
    stopEngine = startSyncEngine({ userId: USER_ID, docId: DOC_ID });
    await new Promise((r) => setTimeout(r, 30));

    // Offline edit on widget A
    useAppStore.getState().toggleSimulateOffline();
    useAppStore.getState().updateWidget('widget-a', { title: 'Offline A' });
    await stopEngine.pushNow();

    // Server advances with edit on widget B only
    server.advanceOnServer((snap, ver) => ({
      ...snap,
      deviceId: 'device-b',
      document: {
        ...snap.document,
        widgets: [wA, { ...wB, title: 'Server B', widgetVersion: ver }],
      },
    }));

    // Reconnect -> 409 triggers auto-merge -> pushes merged v3 with baseVersion: 2
    useAppStore.getState().toggleSimulateOffline();
    await new Promise((r) => setTimeout(r, 80));

    const state = useAppStore.getState();
    expect(state.syncStatus).toBe('synced');
    expect(state.conflictState).toBeNull();
    expect(state.version).toBe(3);
    expect(state.document.widgets.find((w) => w.id === 'widget-a').title).toBe('Offline A');
    expect(state.document.widgets.find((w) => w.id === 'widget-b').title).toBe('Server B');
    expect(await getOutbox(USER_ID, DOC_ID)).toHaveLength(0);
    expect(state.syncLog.some((l) => l.type === 'merged')).toBe(true);
  });

  it('prevents overlapping concurrent flushes via lock', async () => {
    const wA = makeWidget('widget-a', 'Base A', 'bar', 1);
    const v1 = {
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      version: 1,
      document: { title: 'Lock Test', template: 'sales', widgets: [wA] },
    };

    const server = createMockServer(v1);
    globalThis.fetch = server.fetchMock;

    await saveBaseSnapshot(USER_ID, DOC_ID, v1);
    useAppStore.getState().hydrateSnapshot(v1);
    stopEngine = startSyncEngine({ userId: USER_ID, docId: DOC_ID });
    await new Promise((r) => setTimeout(r, 30));

    // Enqueue directly while engine is online, then invoke flushNow 3x concurrently
    const updatedSnap = {
      ...v1,
      document: {
        ...v1.document,
        widgets: [makeWidget('widget-a', 'Queued Edit', 'bar', 2)],
      },
    };
    await enqueueOutbox(USER_ID, DOC_ID, updatedSnap);
    await Promise.all([
      stopEngine.flushNow(),
      stopEngine.flushNow(),
      stopEngine.flushNow(),
    ]);

    expect(server.postCalls).toHaveLength(1);
    expect(await getOutbox(USER_ID, DOC_ID)).toHaveLength(0);
  });

  it('resolves delete-vs-modify conflict with Keep theirs (restores widget, fetches latest version, clears outbox, closes modal)', async () => {
    const w1 = makeWidget('widget-1', 'Base One', 'bar', 1);
    const w2 = { ...makeWidget('widget-2', 'Base Two', 'line', 1), position: 1 };
    const v1 = {
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      version: 1,
      document: { title: 'Delete vs Modify', template: 'sales', widgets: [w1, w2] },
    };

    const server = createMockServer(v1);
    globalThis.fetch = server.fetchMock;

    await saveBaseSnapshot(USER_ID, DOC_ID, v1);
    useAppStore.getState().hydrateSnapshot(v1);
    stopEngine = startSyncEngine({ userId: USER_ID, docId: DOC_ID });
    await new Promise((r) => setTimeout(r, 30));

    // Delete widget-2 while offline
    useAppStore.getState().toggleSimulateOffline();
    useAppStore.getState().removeWidget('widget-2');
    await stopEngine.pushNow();
    expect(await getOutbox(USER_ID, DOC_ID)).toHaveLength(1);

    // Other device edits widget-2 on server (v1 -> v2)
    server.advanceOnServer((snap, ver) => ({
      ...snap,
      deviceId: 'device-b',
      deviceName: 'Chrome on macOS',
      document: {
        ...snap.document,
        widgets: [
          w1,
          { ...w2, title: 'Device B Updated Two', widgetVersion: ver },
        ],
      },
    }));

    // Reconnect -> 409 -> delete-modify conflict detected
    useAppStore.getState().toggleSimulateOffline();
    await new Promise((r) => setTimeout(r, 80));

    const conflictSnap = useAppStore.getState();
    expect(conflictSnap.syncStatus).toBe('conflict');
    expect(conflictSnap.conflictState.mergeResult.conflicts).toHaveLength(1);
    expect(conflictSnap.conflictState.mergeResult.conflicts[0].kind).toBe('delete-modify');
    expect(conflictSnap.conflictState.mergeResult.conflicts[0].mine).toBeNull();
    expect(conflictSnap.conflictState.mergeResult.conflicts[0].theirs.title).toBe(
      'Device B Updated Two'
    );

    // Suppose server advances again to v3 while modal is open before user clicks Apply!
    server.advanceOnServer((snap, ver) => ({
      ...snap,
      deviceId: 'device-b',
      document: {
        ...snap.document,
        widgets: [
          w1,
          { ...w2, title: 'Device B Updated Two', widgetVersion: ver },
        ],
      },
    }));

    // User clicks "Keep theirs" -> "Apply & Sync Resolved State"
    const resolved = await resolveAndPushConflict(USER_ID, DOC_ID, {
      'widget-2': 'theirs',
    });

    const lastPost = server.postCalls[server.postCalls.length - 1];
    expect(lastPost.baseVersion).toBe(3);
    expect(resolved.version).toBe(4);
    expect(resolved.document.widgets).toHaveLength(2);
    expect(resolved.document.widgets.find((w) => w.id === 'widget-2')?.title).toBe(
      'Device B Updated Two'
    );

    const after = useAppStore.getState();
    expect(after.syncStatus).toBe('synced');
    expect(after.conflictState).toBeNull();
    expect(after.outboxCount).toBe(0);
    expect(await getOutbox(USER_ID, DOC_ID)).toHaveLength(0);
    expect((await loadBaseSnapshot(USER_ID, DOC_ID)).version).toBe(4);
    expect(after.syncLog.some((l) => l.type === 'merged')).toBe(true);
  });

  it('resolves delete-vs-modify conflict with Keep mine (deletes widget, clears outbox, closes modal)', async () => {
    const w1 = makeWidget('widget-1', 'Base One', 'bar', 1);
    const w2 = { ...makeWidget('widget-2', 'Base Two', 'line', 1), position: 1 };
    const v1 = {
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      version: 1,
      document: { title: 'Delete vs Modify Mine', template: 'sales', widgets: [w1, w2] },
    };

    const server = createMockServer(v1);
    globalThis.fetch = server.fetchMock;

    await saveBaseSnapshot(USER_ID, DOC_ID, v1);
    useAppStore.getState().hydrateSnapshot(v1);
    stopEngine = startSyncEngine({ userId: USER_ID, docId: DOC_ID });
    await new Promise((r) => setTimeout(r, 30));

    // Delete widget-2 offline
    useAppStore.getState().toggleSimulateOffline();
    useAppStore.getState().removeWidget('widget-2');
    await stopEngine.pushNow();

    // Server edits widget-2 (v1 -> v2)
    server.advanceOnServer((snap, ver) => ({
      ...snap,
      deviceId: 'device-b',
      document: {
        ...snap.document,
        widgets: [
          w1,
          { ...w2, title: 'Device B Updated Two', widgetVersion: ver },
        ],
      },
    }));

    // Reconnect
    useAppStore.getState().toggleSimulateOffline();
    await new Promise((r) => setTimeout(r, 80));

    expect(useAppStore.getState().syncStatus).toBe('conflict');

    // User clicks "Keep mine" -> "Apply & Sync Resolved State"
    const resolved = await resolveAndPushConflict(USER_ID, DOC_ID, {
      'widget-2': 'mine',
    });

    expect(resolved.version).toBe(3);
    expect(resolved.document.widgets).toHaveLength(1);
    expect(resolved.document.widgets[0].id).toBe('widget-1');

    const after = useAppStore.getState();
    expect(after.syncStatus).toBe('synced');
    expect(after.conflictState).toBeNull();
    expect(after.outboxCount).toBe(0);
    expect(await getOutbox(USER_ID, DOC_ID)).toHaveLength(0);
    expect((await loadBaseSnapshot(USER_ID, DOC_ID)).version).toBe(3);
  });

  it('retries once on 409 during resolveAndPushConflict and logs/restores conflict state if push fails', async () => {
    const w1 = makeWidget('widget-1', 'Base One', 'bar', 1);
    const v1 = {
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      version: 1,
      document: { title: 'Retry Test', template: 'sales', widgets: [w1] },
    };

    let postAttempt = 0;
    const serverV2 = {
      ...v1,
      version: 2,
      document: { ...v1.document, widgets: [makeWidget('widget-1', 'Server v2', 'bar', 2)] },
    };
    const serverV3 = {
      ...v1,
      version: 3,
      document: { ...v1.document, widgets: [makeWidget('widget-1', 'Server v3', 'bar', 3)] },
    };

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (String(url).includes('/api/health')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (String(url).includes('/api/state/latest')) {
        // Return stale v2 on initial pre-push pull so the first POST hits 409 with v3!
        return new Response(JSON.stringify({ snapshot: serverV2, version: 2 }), { status: 200 });
      }
      if (String(url).includes('/api/state') && options.method === 'POST') {
        postAttempt += 1;
        const body = JSON.parse(options.body);
        if (postAttempt === 1 && body.baseVersion === 2) {
          return new Response(
            JSON.stringify({ error: 'Version conflict', serverSnapshot: serverV3 }),
            { status: 409 }
          );
        }
        return new Response(
          JSON.stringify({ version: 4, snapshot: { ...body.snapshot, version: 4 } }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    useAppStore.getState().setSyncState({
      syncStatus: 'conflict',
      conflictServerSnapshot: serverV2,
      conflictState: {
        serverSnapshot: serverV2,
        baseSnapshot: v1,
        mergeResult: {
          mergedSnapshot: v1,
          conflicts: [
            {
              widgetId: 'widget-1',
              kind: 'field',
              conflictingFields: ['title'],
              base: w1,
              mine: makeWidget('widget-1', 'Mine', 'bar', 2),
              theirs: makeWidget('widget-1', 'Server v2', 'bar', 2),
            },
          ],
        },
      },
    });

    const resolved = await resolveAndPushConflict(USER_ID, DOC_ID, { 'widget-1': 'mine' });
    expect(postAttempt).toBe(2);
    expect(resolved.version).toBe(4);
    expect(useAppStore.getState().syncStatus).toBe('synced');
    expect(useAppStore.getState().conflictState).toBeNull();
  });

  it('caps repeated 409 retries at 3 total POSTs (1 initial + 2 retries), never labels as offline, and stops with visible error', async () => {
    const wA = makeWidget('widget-a', 'Base A', 'bar', 1);
    const wB = { ...makeWidget('widget-b', 'Base B', 'line', 1), position: 1 };
    const v1 = {
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      version: 1,
      document: { title: 'Loop Cap Test', template: 'sales', widgets: [wA, wB] },
    };

    let serverVer = 1;
    let stopReturning409 = false;
    const postAttempts = [];

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (String(url).includes('/api/health')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (String(url).includes('/api/state/latest')) {
        return new Response(
          JSON.stringify({
            snapshot: {
              ...v1,
              version: serverVer,
              deviceId: 'device-b',
              document: {
                ...v1.document,
                widgets:
                  serverVer === 1
                    ? [wA, wB]
                    : [wA, { ...wB, title: `Server B v${serverVer}`, widgetVersion: serverVer }],
              },
            },
            version: serverVer,
          }),
          { status: 200 }
        );
      }
      if (String(url).includes('/api/state') && options.method === 'POST') {
        const body = JSON.parse(options.body);
        postAttempts.push(body.baseVersion);

        if (!stopReturning409) {
          serverVer += 1;
          const nextServerSnap = {
            ...v1,
            version: serverVer,
            deviceId: 'device-b',
            document: {
              ...v1.document,
              widgets: [wA, { ...wB, title: `Server B v${serverVer}`, widgetVersion: serverVer }],
            },
          };
          return new Response(
            JSON.stringify({ error: 'Version conflict', serverSnapshot: nextServerSnap }),
            { status: 409 }
          );
        }

        return new Response(
          JSON.stringify({
            version: serverVer,
            snapshot: { ...body.snapshot, version: serverVer },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    await saveBaseSnapshot(USER_ID, DOC_ID, v1);
    useAppStore.getState().hydrateSnapshot(v1);
    stopEngine = startSyncEngine({ userId: USER_ID, docId: DOC_ID });
    await new Promise((r) => setTimeout(r, 30));

    // Edit widget A offline and queue in outbox
    useAppStore.getState().toggleSimulateOffline();
    useAppStore.getState().updateWidget('widget-a', { title: 'Offline A' });
    await stopEngine.pushNow();

    // Reconnect while server keeps returning 409 with advancing versions (v2, v3, v4)
    useAppStore.getState().toggleSimulateOffline();
    await new Promise((r) => setTimeout(r, 120));

    // Must make at most 3 POSTs (1 initial flush + 2 merge retries), using advancing baseVersions
    expect(postAttempts).toEqual([1, 2, 3]);

    const afterCap = useAppStore.getState();
    // Never labelled as offline!
    expect(afterCap.syncStatus).toBe('error');
    expect(afterCap.syncError).toMatch(/409 Conflict/i);
    expect(afterCap.syncLog.some((l) => l.type === 'error')).toBe(true);

    // Wait a bit more to confirm NO background auto-loop occurs
    await new Promise((r) => setTimeout(r, 100));
    expect(postAttempts).toHaveLength(3);

    // Now server stabilizes and user clicks Retry -> succeeds!
    stopReturning409 = true;
    await stopEngine.retryNow();
    expect(useAppStore.getState().syncStatus).toBe('synced');
    expect(useAppStore.getState().syncError).toBeNull();
    expect(await getOutbox(USER_ID, DOC_ID)).toHaveLength(0);
  });

  it('drops the outbox without pushing if the merged result is identical to serverSnapshot', async () => {
    const wA = makeWidget('widget-a', 'Base A', 'bar', 1);
    const v1 = {
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      version: 1,
      document: { title: 'Convergent Dash', template: 'sales', widgets: [wA] },
    };

    const server = createMockServer(v1);
    globalThis.fetch = server.fetchMock;

    await saveBaseSnapshot(USER_ID, DOC_ID, v1);
    useAppStore.getState().hydrateSnapshot(v1);
    stopEngine = startSyncEngine({ userId: USER_ID, docId: DOC_ID });
    await new Promise((r) => setTimeout(r, 30));

    // Both offline Device A and Device B make the exact same edit to widget-a
    useAppStore.getState().toggleSimulateOffline();
    useAppStore.getState().updateWidget('widget-a', { title: 'Same Title' });
    await stopEngine.pushNow();

    server.advanceOnServer((snap, ver) => ({
      ...snap,
      deviceId: 'device-b',
      document: {
        ...snap.document,
        widgets: [makeWidget('widget-a', 'Same Title', 'bar', ver)],
      },
    }));

    // Reconnect -> 1st POST gets 409 -> merge sees identical content -> drops outbox without a 2nd POST!
    useAppStore.getState().toggleSimulateOffline();
    await new Promise((r) => setTimeout(r, 80));

    expect(server.postCalls).toHaveLength(1);
    expect(await getOutbox(USER_ID, DOC_ID)).toHaveLength(0);
    expect(useAppStore.getState().syncStatus).toBe('synced');
    expect(useAppStore.getState().version).toBe(2);
  });

  it('marks non-409 HTTP errors as Sync error rather than Offline', async () => {
    const wA = makeWidget('widget-a', 'Base A', 'bar', 1);
    const v1 = {
      ...createInitialSnapshot({ userId: USER_ID, docId: DOC_ID, role: 'editor' }),
      version: 1,
      document: { title: 'HTTP 500 Test', template: 'sales', widgets: [wA] },
    };

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (String(url).includes('/api/health')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (String(url).includes('/api/state/latest')) {
        return new Response(JSON.stringify({ snapshot: v1, version: 1 }), { status: 200 });
      }
      if (String(url).includes('/api/state') && options.method === 'POST') {
        return new Response(JSON.stringify({ error: 'Database write failed' }), { status: 500 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    await saveBaseSnapshot(USER_ID, DOC_ID, v1);
    useAppStore.getState().hydrateSnapshot(v1);
    stopEngine = startSyncEngine({ userId: USER_ID, docId: DOC_ID });
    await new Promise((r) => setTimeout(r, 30));

    useAppStore.getState().updateWidget('widget-a', { title: 'Edited' });
    await stopEngine.pushNow();

    const state = useAppStore.getState();
    expect(state.syncStatus).toBe('error');
    expect(state.syncError).toContain('Database write failed');
  });
});
