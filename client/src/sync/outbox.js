import { get, set, del } from 'idb-keyval';

const OUTBOX_PREFIX = 'statesync_outbox';

export function outboxKey(userId, docId) {
  return `${OUTBOX_PREFIX}:${userId}:${docId}`;
}

export async function getOutbox(userId, docId) {
  if (!userId || !docId) return [];
  try {
    const items = await get(outboxKey(userId, docId));
    return Array.isArray(items) ? items : [];
  } catch (err) {
    console.error('Failed to read outbox:', err);
    return [];
  }
}

/**
 * Queued snapshots are cumulative full-state snapshots, so we collapse the
 * outbox to a single entry containing the newest snapshot.
 */
export async function enqueueOutbox(userId, docId, snapshot) {
  if (!userId || !docId || !snapshot) return [];
  const entry = {
    id: `ob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    queuedAt: new Date().toISOString(),
    snapshot,
  };
  const collapsed = [entry];
  await set(outboxKey(userId, docId), collapsed);
  return collapsed;
}

export async function clearOutbox(userId, docId) {
  if (!userId || !docId) return;
  await del(outboxKey(userId, docId));
}

/**
 * Flushes the collapsed outbox snapshot to the server.
 * Stops immediately on 409 conflict (returning serverSnapshot + queuedSnapshot)
 * or network failure (preserving the queued snapshot).
 */
export async function flushOutbox(userId, docId, pushFn, initialBaseVersion, onItemFlushed) {
  const queue = await getOutbox(userId, docId);
  if (queue.length === 0) {
    return {
      status: 'empty',
      flushedCount: 0,
      latestVersion: initialBaseVersion,
      remaining: [],
    };
  }

  // Always push the newest cumulative snapshot even if legacy multi-item entries exist
  const latestItem = queue[queue.length - 1];
  const baseVersion =
    typeof initialBaseVersion === 'number'
      ? initialBaseVersion
      : latestItem.snapshot?.version || 0;

  try {
    const result = await pushFn(latestItem.snapshot, baseVersion);
    const nextVersion = result.version;
    await clearOutbox(userId, docId);

    if (onItemFlushed) {
      onItemFlushed({
        version: nextVersion,
        flushedCount: 1,
        remainingCount: 0,
      });
    }

    return {
      status: 'synced',
      flushedCount: 1,
      latestVersion: nextVersion,
      snapshot: result.snapshot || { ...latestItem.snapshot, version: nextVersion },
      remaining: [],
    };
  } catch (err) {
    if (err?.status === 409) {
      return {
        status: 'conflict',
        flushedCount: 0,
        latestVersion: baseVersion,
        serverSnapshot: err.data?.serverSnapshot || null,
        queuedSnapshot: latestItem.snapshot,
        remaining: [latestItem],
      };
    }
    return {
      status: 'error',
      flushedCount: 0,
      latestVersion: baseVersion,
      error: err,
      remaining: [latestItem],
    };
  }
}
