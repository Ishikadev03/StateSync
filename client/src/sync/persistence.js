import { get, set, del } from 'idb-keyval';
import { extractSnapshot, useAppStore } from '../store/useAppStore.js';

const SNAPSHOT_PREFIX = 'statesync_snapshot';
const BASE_PREFIX = 'statesync_base';
const LAST_ACTIVE_PREFIX = 'statesync_last_active';

export function snapshotKey(userId, docId) {
  return `${SNAPSHOT_PREFIX}:${userId}:${docId}`;
}

export function baseSnapshotKey(userId, docId) {
  return `${BASE_PREFIX}:${userId}:${docId}`;
}

export function lastActiveKey(userId) {
  return `${LAST_ACTIVE_PREFIX}:${userId}`;
}

export async function loadBaseSnapshot(userId, docId) {
  if (!userId || !docId) return null;
  try {
    return (await get(baseSnapshotKey(userId, docId))) || null;
  } catch {
    return null;
  }
}

export async function saveBaseSnapshot(userId, docId, snapshot) {
  if (!userId || !docId || !snapshot) return;
  try {
    await set(baseSnapshotKey(userId, docId), snapshot);
  } catch (err) {
    console.error('Failed to write base snapshot to IndexedDB:', err);
  }
}

export async function clearBaseSnapshot(userId, docId) {
  if (!userId || !docId) return;
  try {
    await del(baseSnapshotKey(userId, docId));
  } catch {
    // ignore
  }
}

export async function loadLocalSnapshot(userId, docId) {
  if (!userId || !docId) return null;
  try {
    return (await get(snapshotKey(userId, docId))) || null;
  } catch (err) {
    console.error('Failed to read snapshot from IndexedDB:', err);
    return null;
  }
}

export async function saveLocalSnapshot(snapshot) {
  if (!snapshot?.userId || !snapshot?.docId) return;
  try {
    await set(snapshotKey(snapshot.userId, snapshot.docId), snapshot);
    await set(lastActiveKey(snapshot.userId), {
      docId: snapshot.docId,
      route: snapshot.ui?.route || `/editor/${snapshot.docId}`,
      updatedAt: snapshot.updatedAt,
    });
  } catch (err) {
    console.error('Failed to write snapshot to IndexedDB:', err);
  }
}

export async function clearLocalSnapshot(userId, docId) {
  if (!userId || !docId) return;
  try {
    await del(snapshotKey(userId, docId));
  } catch (err) {
    console.error('Failed to clear snapshot from IndexedDB:', err);
  }
}

export async function loadLastActiveSession(userId) {
  if (!userId) return null;
  try {
    return (await get(lastActiveKey(userId))) || null;
  } catch {
    return null;
  }
}

export async function clearLastActiveSession(userId) {
  if (!userId) return;
  try {
    await del(lastActiveKey(userId));
  } catch {
    // ignore
  }
}

/**
 * Subscribes to Zustand store changes and persists snapshots to IndexedDB
 * with a 500ms debounce, plus immediate flush on pagehide/visibilitychange.
 */
export function startLocalPersistence(onSaved) {
  let timer = null;
  let lastSerialized = '';

  const flushNow = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const state = useAppStore.getState();
    if (!state.isHydrated || !state.userId || !state.docId) return;
    const snap = extractSnapshot(state);
    const serialized = JSON.stringify(snap);
    if (serialized === lastSerialized) return;
    lastSerialized = serialized;
    saveLocalSnapshot(snap).then(() => {
      if (onSaved) onSaved(snap);
    });
  };

  const unsubscribe = useAppStore.subscribe((state) => {
    if (!state.isHydrated || !state.userId || !state.docId) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      flushNow();
    }, 500);
  });

  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') {
      flushNow();
    }
  };

  const handleUnload = () => {
    flushNow();
  };

  window.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handleUnload);
  window.addEventListener('beforeunload', handleUnload);

  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
    window.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('pagehide', handleUnload);
    window.removeEventListener('beforeunload', handleUnload);
  };
}
