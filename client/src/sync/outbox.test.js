import { describe, it, expect, beforeEach } from 'vitest';
import {
  enqueueOutbox,
  getOutbox,
  clearOutbox,
  flushOutbox,
} from './outbox.js';

const USER_ID = 'user-outbox-1';
const DOC_ID = 'doc-outbox-1';

function makeSnap(step, title) {
  return {
    userId: USER_ID,
    docId: DOC_ID,
    deviceId: 'device-a',
    version: 1,
    updatedAt: new Date().toISOString(),
    workflow: { step, completedSteps: [] },
    document: { title, template: 'sales', widgets: [] },
  };
}

describe('IndexedDB Collapsed Offline Outbox', () => {
  beforeEach(async () => {
    await clearOutbox(USER_ID, DOC_ID);
  });

  it('collapses multiple offline edits into a single entry with the newest snapshot', async () => {
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(1, 'Edit 1'));
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(2, 'Edit 2'));
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(2, 'Edit 3'));

    const queued = await getOutbox(USER_ID, DOC_ID);
    expect(queued).toHaveLength(1);
    expect(queued[0].snapshot.document.title).toBe('Edit 3');
    expect(queued[0].snapshot.workflow.step).toBe(2);
  });

  it('flushes the newest cumulative snapshot on reconnect and clears outbox', async () => {
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(2, 'Offline Edit 1'));
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(2, 'Offline Edit 2'));
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(3, 'Offline Edit 3'));

    const sent = [];
    const mockPush = async (snapshot, baseVersion) => {
      sent.push({ title: snapshot.document.title, baseVersion });
      return { version: baseVersion + 1 };
    };

    const result = await flushOutbox(USER_ID, DOC_ID, mockPush, 1);

    expect(result.status).toBe('synced');
    expect(result.flushedCount).toBe(1);
    expect(result.latestVersion).toBe(2);
    expect(sent).toEqual([{ title: 'Offline Edit 3', baseVersion: 1 }]);

    const remaining = await getOutbox(USER_ID, DOC_ID);
    expect(remaining).toHaveLength(0);
  });

  it('returns conflict with serverSnapshot and queuedSnapshot on 409', async () => {
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(2, 'Offline Edit A'));
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(3, 'Offline Edit B'));

    const serverWinner = makeSnap(2, 'Device B Winner');
    serverWinner.version = 5;

    const mockPush = async () => {
      const err = new Error('Conflict');
      err.status = 409;
      err.data = { serverSnapshot: serverWinner };
      throw err;
    };

    const result = await flushOutbox(USER_ID, DOC_ID, mockPush, 1);

    expect(result.status).toBe('conflict');
    expect(result.flushedCount).toBe(0);
    expect(result.serverSnapshot.version).toBe(5);
    expect(result.queuedSnapshot.document.title).toBe('Offline Edit B');

    const persistedRemaining = await getOutbox(USER_ID, DOC_ID);
    expect(persistedRemaining).toHaveLength(1);
    expect(persistedRemaining[0].snapshot.document.title).toBe('Offline Edit B');
  });

  it('pauses flush on network error and preserves the queued snapshot', async () => {
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(2, 'Queued 1'));
    await enqueueOutbox(USER_ID, DOC_ID, makeSnap(2, 'Queued 2'));

    const mockPush = async () => {
      throw new TypeError('Failed to fetch');
    };

    const result = await flushOutbox(USER_ID, DOC_ID, mockPush, 2);
    expect(result.status).toBe('error');
    expect(result.flushedCount).toBe(0);

    const remaining = await getOutbox(USER_ID, DOC_ID);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].snapshot.document.title).toBe('Queued 2');
  });
});
