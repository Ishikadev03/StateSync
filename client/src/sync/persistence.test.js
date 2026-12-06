import { describe, it, expect, beforeEach } from 'vitest';
import {
  useAppStore,
  createInitialSnapshot,
  extractSnapshot,
} from '../store/useAppStore.js';
import {
  saveLocalSnapshot,
  loadLocalSnapshot,
  clearLocalSnapshot,
  loadLastActiveSession,
  clearLastActiveSession,
  startLocalPersistence,
} from './persistence.js';

const USER_ID = 'user-test-1';
const DOC_ID = 'doc-test-1';

function resetInMemoryStore() {
  useAppStore.setState({
    ...createInitialSnapshot(),
    isHydrated: false,
    recoveryBannerMessage: null,
  });
}

describe('IndexedDB Persistence & Reload Recovery', () => {
  beforeEach(async () => {
    resetInMemoryStore();
    await clearLocalSnapshot(USER_ID, DOC_ID);
    await clearLastActiveSession(USER_ID);
  });

  it('saves a snapshot to IndexedDB and restores step, selected widget, widgets, unsaved edits, and tempCalc after reload', async () => {
    const store = useAppStore.getState();
    store.initDocument({
      userId: USER_ID,
      docId: DOC_ID,
      title: 'Q4 Revenue Dash',
      template: 'blank',
      role: 'editor',
    });

    // Step 1 -> choose sales template (loads 4 widgets, advances to step 2)
    store.chooseTemplate('sales', true);
    // Add an extra widget, select it, and edit its title
    store.addWidget('bar');
    const addedWidgetId = useAppStore.getState().ui.selectedWidgetId;
    store.updateWidget(addedWidgetId, { title: 'Custom ARR Chart' });

    // Compute temporary calculation over 2 widgets
    const allWidgets = useAppStore.getState().document.widgets;
    store.toggleTempCalcInput(allWidgets[0].id);
    store.toggleTempCalcInput(addedWidgetId);
    store.setTempCalcOp('avg');
    store.computeTempCalc();

    // Also record scroll position and an unfinished publish action
    store.setScrollY(420);
    store.startPublish();

    const beforeReload = extractSnapshot(useAppStore.getState());
    await saveLocalSnapshot(beforeReload);

    // Simulate browser reload: wipe in-memory Zustand store completely
    resetInMemoryStore();
    expect(useAppStore.getState().document.widgets).toHaveLength(0);
    expect(useAppStore.getState().workflow.step).toBe(1);
    expect(useAppStore.getState().tempCalc.result).toBeNull();

    // Rehydrate from IndexedDB as EditorPage does on mount
    const loaded = await loadLocalSnapshot(USER_ID, DOC_ID);
    expect(loaded).not.toBeNull();
    useAppStore.getState().hydrateSnapshot(loaded, 'Restored from IndexedDB');

    const afterReload = useAppStore.getState();
    expect(afterReload.workflow.step).toBe(2);
    expect(afterReload.ui.selectedWidgetId).toBe(addedWidgetId);
    expect(afterReload.ui.scrollY).toBe(420);
    expect(afterReload.document.title).toBe('Q4 Revenue Dash');
    expect(afterReload.document.widgets).toHaveLength(5);

    const restoredWidget = afterReload.document.widgets.find((w) => w.id === addedWidgetId);
    expect(restoredWidget?.title).toBe('Custom ARR Chart');
    expect(restoredWidget?.widgetVersion).toBe(2);

    expect(afterReload.unsaved.dirtyWidgetIds).toContain(addedWidgetId);
    expect(afterReload.unsaved.pendingActions).toHaveLength(1);
    expect(afterReload.unsaved.pendingActions[0].type).toBe('publish_confirm');

    expect(afterReload.tempCalc.inputs).toEqual([allWidgets[0].id, addedWidgetId]);
    expect(afterReload.tempCalc.op).toBe('avg');
    expect(afterReload.tempCalc.result).not.toBeNull();
    expect(afterReload.tempCalc.result.op).toBe('avg');
    expect(afterReload.tempCalc.result.breakdown).toHaveLength(2);
  });

  it('debounces automatic IndexedDB writes by 500ms on store mutations', async () => {
    useAppStore.getState().initDocument({
      userId: USER_ID,
      docId: DOC_ID,
      title: 'Debounce Test',
      template: 'blank',
      role: 'editor',
    });

    let saveCount = 0;
    const stop = startLocalPersistence(() => {
      saveCount += 1;
    });

    try {
      useAppStore.getState().chooseTemplate('analytics', true);
      useAppStore.getState().addWidget('stat');
      const selectedId = useAppStore.getState().ui.selectedWidgetId;
      useAppStore.getState().updateWidget(selectedId, { title: 'Live Users KPI' });

      // Immediately after synchronous mutations, debounce has not fired yet
      expect(saveCount).toBe(0);

      // Wait past the 500ms debounce window
      await new Promise((r) => setTimeout(r, 650));

      expect(saveCount).toBe(1);
      const saved = await loadLocalSnapshot(USER_ID, DOC_ID);
      expect(saved.workflow.step).toBe(2);
      expect(saved.ui.selectedWidgetId).toBe(selectedId);
      expect(saved.document.widgets.find((w) => w.id === selectedId)?.title).toBe(
        'Live Users KPI'
      );
    } finally {
      stop();
    }
  });

  it('flushes immediately on pagehide / visibilitychange so abrupt tab close loses nothing', async () => {
    useAppStore.getState().initDocument({
      userId: USER_ID,
      docId: DOC_ID,
      title: 'Crash Test',
      template: 'blank',
      role: 'editor',
    });

    const stop = startLocalPersistence();
    try {
      useAppStore.getState().chooseTemplate('blank', true);
      useAppStore.getState().addWidget('line');
      const wid = useAppStore.getState().ui.selectedWidgetId;
      useAppStore.getState().updateWidget(wid, { title: 'Unsaved Before Crash' });

      // Dispatch pagehide before the 500ms debounce finishes
      window.dispatchEvent(new Event('pagehide'));
      // Allow microtask / IDB promise to settle
      await new Promise((r) => setTimeout(r, 50));

      const recovered = await loadLocalSnapshot(USER_ID, DOC_ID);
      expect(recovered).not.toBeNull();
      expect(recovered.document.widgets[0].title).toBe('Unsaved Before Crash');

      const lastActive = await loadLastActiveSession(USER_ID);
      expect(lastActive?.docId).toBe(DOC_ID);
      expect(lastActive?.route).toBe(`/editor/${DOC_ID}`);
    } finally {
      stop();
    }
  });

  it('prevents viewer role from mutating document or tempCalc state', () => {
    const store = useAppStore.getState();
    store.initDocument({
      userId: 'viewer-1',
      docId: DOC_ID,
      title: 'Read Only Dash',
      template: 'sales',
      role: 'viewer',
    });

    store.addWidget('bar');
    store.chooseTemplate('analytics', true);
    store.toggleTempCalcInput('fake-id');

    const after = useAppStore.getState();
    expect(after.document.widgets).toHaveLength(0);
    expect(after.workflow.step).toBe(1);
    expect(after.tempCalc.inputs).toHaveLength(0);
  });
});
