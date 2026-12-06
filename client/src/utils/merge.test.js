import { describe, it, expect } from 'vitest';
import { applyConflictResolutions, mergeSnapshots } from './merge.js';

function makeWidget(id, overrides = {}) {
  return {
    id,
    type: 'bar',
    title: `Widget ${id}`,
    config: { datasetKey: 'revenue', color: '#6366f1' },
    position: 0,
    widgetVersion: 1,
    updatedAt: '2026-12-05T10:00:00.000Z',
    ...overrides,
  };
}

function makeSnapshot(widgets, overrides = {}) {
  return {
    userId: 'u1',
    docId: 'd1',
    deviceId: 'dev-1',
    deviceName: 'Chrome on Windows',
    version: 1,
    updatedAt: '2026-12-05T10:00:00.000Z',
    workflow: { step: 2, completedSteps: [1] },
    ui: { selectedWidgetId: widgets[0]?.id || null, route: '/editor/d1', scrollY: 0, openPanels: [] },
    document: {
      title: 'Sales Dash',
      template: 'sales',
      widgets,
    },
    unsaved: { dirtyWidgetIds: [], pendingActions: [] },
    tempCalc: { inputs: [], op: 'sum', result: null },
    permissions: { role: 'editor' },
    ...overrides,
  };
}

describe('Per-Widget Three-Way Merge (mergeSnapshots)', () => {
  it('auto-merges one-sided changes across different widgets and different fields on the same widget', () => {
    const w1 = makeWidget('w1', { position: 0, title: 'Original W1', type: 'bar' });
    const w2 = makeWidget('w2', { position: 1, title: 'Original W2', type: 'line' });

    const base = makeSnapshot([w1, w2], { version: 1 });
    // Local changes w1.title and w2.title
    const local = makeSnapshot(
      [
        makeWidget('w1', { position: 0, title: 'Local W1 Title', type: 'bar', widgetVersion: 2 }),
        makeWidget('w2', { position: 1, title: 'Local W2 Title', type: 'line', widgetVersion: 2 }),
      ],
      { version: 1 }
    );
    // Server changes w1.type (different field on w1!) while leaving w2 alone
    const server = makeSnapshot(
      [
        makeWidget('w1', { position: 0, title: 'Original W1', type: 'stat', widgetVersion: 2 }),
        w2,
      ],
      { version: 2, deviceId: 'dev-2' }
    );

    const result = mergeSnapshots({ base, local, server });

    expect(result.hasConflicts).toBe(false);
    expect(result.conflicts).toHaveLength(0);
    expect(result.mergedSnapshot.version).toBe(2);

    const mergedW1 = result.mergedSnapshot.document.widgets.find((w) => w.id === 'w1');
    const mergedW2 = result.mergedSnapshot.document.widgets.find((w) => w.id === 'w2');
    expect(mergedW1.title).toBe('Local W1 Title');
    expect(mergedW1.type).toBe('stat');
    expect(mergedW2.title).toBe('Local W2 Title');
  });

  it('flags a conflict when both sides modify the same field differently', () => {
    const w1 = makeWidget('w1', { position: 0, title: 'Initial Revenue' });
    const base = makeSnapshot([w1], { version: 1 });

    const local = makeSnapshot(
      [makeWidget('w1', { position: 0, title: 'Mine Revenue', widgetVersion: 2 })],
      { version: 1 }
    );
    const server = makeSnapshot(
      [makeWidget('w1', { position: 0, title: 'Theirs ARR', widgetVersion: 2 })],
      { version: 2, deviceId: 'dev-2' }
    );

    const result = mergeSnapshots({ base, local, server });

    expect(result.hasConflicts).toBe(true);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].widgetId).toBe('w1');
    expect(result.conflicts[0].kind).toBe('field');
    expect(result.conflicts[0].conflictingFields).toEqual(['title']);
    expect(result.conflicts[0].mine.title).toBe('Mine Revenue');
    expect(result.conflicts[0].theirs.title).toBe('Theirs ARR');
  });

  it('applies additions from both sides when added independently', () => {
    const w1 = makeWidget('w1', { position: 0 });
    const base = makeSnapshot([w1], { version: 1 });

    const local = makeSnapshot(
      [w1, makeWidget('w_local', { position: 1, title: 'Added on A' })],
      { version: 1 }
    );
    const server = makeSnapshot(
      [w1, makeWidget('w_server', { position: 2, title: 'Added on B' })],
      { version: 2, deviceId: 'dev-2' }
    );

    const result = mergeSnapshots({ base, local, server });

    expect(result.hasConflicts).toBe(false);
    const titles = result.mergedSnapshot.document.widgets.map((w) => w.title);
    expect(titles).toContain('Added on A');
    expect(titles).toContain('Added on B');
    expect(result.mergedSnapshot.document.widgets).toHaveLength(3);
  });

  it('applies one-sided removal when the other side did not modify the widget', () => {
    const w1 = makeWidget('w1', { position: 0 });
    const w2 = makeWidget('w2', { position: 1, title: 'To Delete' });
    const base = makeSnapshot([w1, w2], { version: 1 });

    // Local deletes w2; server leaves w2 untouched and edits w1
    const local = makeSnapshot([w1], { version: 1 });
    const server = makeSnapshot(
      [makeWidget('w1', { position: 0, title: 'Server Edited W1' }), w2],
      { version: 2, deviceId: 'dev-2' }
    );

    const result = mergeSnapshots({ base, local, server });
    expect(result.hasConflicts).toBe(false);
    expect(result.mergedSnapshot.document.widgets).toHaveLength(1);
    expect(result.mergedSnapshot.document.widgets[0].title).toBe('Server Edited W1');
  });

  it('flags delete-modify conflict if removed on one side and edited on the other', () => {
    const w1 = makeWidget('w1', { position: 0, title: 'Base Title' });
    const base = makeSnapshot([w1], { version: 1 });

    const local = makeSnapshot([], { version: 1 });
    const server = makeSnapshot(
      [makeWidget('w1', { position: 0, title: 'Edited on B', widgetVersion: 2 })],
      { version: 2, deviceId: 'dev-2' }
    );

    const result = mergeSnapshots({ base, local, server });
    expect(result.hasConflicts).toBe(true);
    expect(result.conflicts[0].kind).toBe('delete-modify');
    expect(result.conflicts[0].mine).toBeNull();
    expect(result.conflicts[0].theirs.title).toBe('Edited on B');
  });

  it('applies Keep mine, Keep theirs, and Keep both (duplicate) resolutions cleanly', () => {
    const w1 = makeWidget('w1', { position: 0, title: 'Base' });
    const base = makeSnapshot([w1], { version: 1 });
    const local = makeSnapshot([makeWidget('w1', { position: 0, title: 'Mine' })], { version: 1 });
    const server = makeSnapshot([makeWidget('w1', { position: 0, title: 'Theirs' })], {
      version: 3,
      deviceId: 'dev-2',
    });

    const { mergedSnapshot, conflicts } = mergeSnapshots({ base, local, server });

    const keptMine = applyConflictResolutions({
      mergedSnapshot,
      conflicts,
      resolutions: { w1: 'mine' },
      serverVersion: 3,
    });
    expect(keptMine.version).toBe(3);
    expect(keptMine.document.widgets).toHaveLength(1);
    expect(keptMine.document.widgets[0].title).toBe('Mine');

    const keptTheirs = applyConflictResolutions({
      mergedSnapshot,
      conflicts,
      resolutions: { w1: 'theirs' },
      serverVersion: 3,
    });
    expect(keptTheirs.document.widgets).toHaveLength(1);
    expect(keptTheirs.document.widgets[0].title).toBe('Theirs');

    const keptBoth = applyConflictResolutions({
      mergedSnapshot,
      conflicts,
      resolutions: { w1: 'both' },
      serverVersion: 3,
    });
    expect(keptBoth.document.widgets).toHaveLength(2);
    expect(keptBoth.document.widgets[0].title).toBe('Mine');
    expect(keptBoth.document.widgets[1].title).toBe('Theirs (copy)');
    expect(keptBoth.document.widgets.map((w) => w.position)).toEqual([0, 1]);
  });

  it('resolves delete-vs-modify conflicts cleanly for both Keep mine (delete) and Keep theirs (restore)', () => {
    const w1 = makeWidget('w1', { position: 0, title: 'Keep Me' });
    const w2 = makeWidget('w2', { position: 1, title: 'Deleted Locally' });
    const base = makeSnapshot([w1, w2], { version: 1 });

    // Local deleted w2; server edited w2's title
    const local = makeSnapshot([w1], {
      version: 1,
      tempCalc: { inputs: ['w1', 'w2'], op: 'sum', result: null },
    });
    const server = makeSnapshot(
      [w1, makeWidget('w2', { position: 1, title: 'Server Edited W2', widgetVersion: 2 })],
      { version: 2, deviceId: 'dev-2' }
    );

    const { mergedSnapshot, conflicts } = mergeSnapshots({ base, local, server });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].kind).toBe('delete-modify');

    // Keep mine -> widget remains deleted and tempCalc.inputs is cleaned up
    const keptMine = applyConflictResolutions({
      mergedSnapshot,
      conflicts,
      resolutions: { w2: 'mine' },
      serverVersion: 2,
    });
    expect(keptMine.document.widgets).toHaveLength(1);
    expect(keptMine.document.widgets[0].id).toBe('w1');
    expect(keptMine.tempCalc.inputs).toEqual(['w1']);

    // Keep theirs -> server's edited widget is restored with bumped widgetVersion
    const keptTheirs = applyConflictResolutions({
      mergedSnapshot,
      conflicts,
      resolutions: { w2: 'theirs' },
      serverVersion: 2,
    });
    expect(keptTheirs.document.widgets).toHaveLength(2);
    const restored = keptTheirs.document.widgets.find((w) => w.id === 'w2');
    expect(restored.title).toBe('Server Edited W2');
    expect(restored.widgetVersion).toBe(3);
  });
});
