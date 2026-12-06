import { describe, it, expect } from 'vitest';
import {
  evaluateResumeCandidate,
  formatResumeMessage,
  formatTimeAgo,
  pickBestResumeOffer,
} from './resume.js';

const NOW = new Date('2026-12-05T12:00:00.000Z').getTime();

function makeSnap(overrides = {}) {
  return {
    userId: 'u1',
    docId: 'doc-1',
    deviceId: 'laptop-a',
    deviceName: 'Chrome on Windows',
    version: 2,
    updatedAt: '2026-12-05T11:55:00.000Z',
    workflow: { step: 2, completedSteps: [1] },
    ui: {
      selectedWidgetId: 'w2',
      route: '/editor/doc-1',
      scrollY: 320,
      openPanels: ['inspector', 'tempCalc'],
    },
    document: {
      title: 'Q4 Growth Dashboard',
      template: 'sales',
      widgets: [{ id: 'w1' }, { id: 'w2' }, { id: 'w3' }],
    },
    unsaved: {
      dirtyWidgetIds: ['w2', 'w3'],
      pendingActions: [],
    },
    tempCalc: {
      inputs: ['w1', 'w2'],
      op: 'sum',
      result: { op: 'sum', value: 1200 },
    },
    permissions: { role: 'editor' },
    ...overrides,
  };
}

describe('Cross-Device Resume Banner Logic', () => {
  it('formats relative time strings cleanly', () => {
    expect(formatTimeAgo('2026-12-05T11:59:55.000Z', NOW)).toBe('just now');
    expect(formatTimeAgo('2026-12-05T11:55:00.000Z', NOW)).toBe('5m ago');
    expect(formatTimeAgo('2026-12-05T10:00:00.000Z', NOW)).toBe('2h ago');
    expect(formatTimeAgo('2026-12-03T12:00:00.000Z', NOW)).toBe('2d ago');
  });

  it('offers cross-device server snapshot when logging in on a new device with no local state', () => {
    const serverSnap = makeSnap({
      unsaved: {
        dirtyWidgetIds: ['w2', 'w3'],
        pendingActions: [
          { id: 'act1', type: 'publish_confirm', label: 'Publish started — awaiting confirmation' },
        ],
      },
    });

    const offer = evaluateResumeCandidate({
      localSnapshot: null,
      serverSnapshot: serverSnap,
      currentDeviceId: 'tablet-b',
      nowMs: NOW,
    });

    expect(offer).not.toBeNull();
    expect(offer.source).toBe('server');
    expect(offer.isCrossDevice).toBe(true);
    expect(offer.step).toBe(2);
    expect(offer.unsavedCount).toBe(3);
    expect(offer.pendingActions).toHaveLength(1);
    expect(offer.route).toBe('/editor/doc-1');

    expect(formatResumeMessage(offer)).toBe(
      "You were editing 'Q4 Growth Dashboard' on Chrome on Windows at step 2 with 3 unsaved changes, 5m ago."
    );
  });

  it('prefers local snapshot when local has unsaved offline edits ahead of server', () => {
    const serverSnap = makeSnap({
      version: 1,
      updatedAt: '2026-12-05T11:40:00.000Z',
    });
    const localSnap = makeSnap({
      deviceId: 'tablet-b',
      deviceName: 'Safari on iOS',
      version: 1,
      updatedAt: '2026-12-05T11:58:00.000Z',
      unsaved: { dirtyWidgetIds: ['w1'], pendingActions: [] },
    });

    const offer = evaluateResumeCandidate({
      localSnapshot: localSnap,
      serverSnapshot: serverSnap,
      currentDeviceId: 'tablet-b',
      nowMs: NOW,
    });

    expect(offer.source).toBe('local');
    expect(offer.deviceName).toBe('Safari on iOS');
    expect(offer.unsavedCount).toBe(1);
    expect(formatResumeMessage(offer)).toBe(
      "You were editing 'Q4 Growth Dashboard' on Safari on iOS at step 2 with 1 unsaved change, 2m ago."
    );
  });

  it('returns null when neither local nor server snapshot has meaningful edits', () => {
    const emptyStub = makeSnap({
      version: 0,
      workflow: { step: 1, completedSteps: [] },
      document: { title: 'Empty', template: 'blank', widgets: [] },
      unsaved: { dirtyWidgetIds: [], pendingActions: [] },
      tempCalc: { inputs: [], op: 'sum', result: null },
    });

    const offer = evaluateResumeCandidate({
      localSnapshot: emptyStub,
      serverSnapshot: null,
      currentDeviceId: 'tablet-b',
      nowMs: NOW,
    });

    expect(offer).toBeNull();
  });

  it('picks the most recent resume offer across multiple dashboards', () => {
    const older = evaluateResumeCandidate({
      localSnapshot: null,
      serverSnapshot: makeSnap({
        docId: 'doc-old',
        updatedAt: '2026-12-05T09:00:00.000Z',
        document: { title: 'Old Dash', template: 'sales', widgets: [{ id: 'w1' }] },
      }),
      currentDeviceId: 'tablet-b',
      nowMs: NOW,
    });

    const newer = evaluateResumeCandidate({
      localSnapshot: null,
      serverSnapshot: makeSnap({
        docId: 'doc-new',
        updatedAt: '2026-12-05T11:59:00.000Z',
        document: { title: 'Latest Dash', template: 'analytics', widgets: [{ id: 'w1' }] },
      }),
      currentDeviceId: 'tablet-b',
      nowMs: NOW,
    });

    const best = pickBestResumeOffer([older, null, newer]);
    expect(best.docId).toBe('doc-new');
    expect(best.docName).toBe('Latest Dash');
  });
});
