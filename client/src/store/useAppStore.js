import { create } from 'zustand';
import { getDeviceId, getDeviceName } from '../utils/device.js';
import { TEMPLATES, createWidget, getWidgetNumericTotal } from '../utils/templates.js';

export function createInitialSnapshot({
  userId = '',
  docId = '',
  title = 'Untitled Dashboard',
  template = 'blank',
  role = 'editor',
} = {}) {
  const now = new Date().toISOString();
  return {
    userId,
    docId,
    deviceId: getDeviceId(),
    deviceName: getDeviceName(),
    version: 0,
    updatedAt: now,
    workflow: {
      step: 1,
      completedSteps: [],
    },
    ui: {
      selectedWidgetId: null,
      route: docId ? `/editor/${docId}` : '/',
      scrollY: 0,
      openPanels: ['inspector'],
    },
    document: {
      title,
      template,
      widgets: [],
    },
    unsaved: {
      dirtyWidgetIds: [],
      pendingActions: [],
    },
    tempCalc: {
      inputs: [],
      op: 'sum',
      result: null,
    },
    permissions: {
      role,
    },
  };
}

export function extractSnapshot(state) {
  return {
    userId: state.userId,
    docId: state.docId,
    deviceId: state.deviceId,
    deviceName: state.deviceName,
    version: state.version,
    updatedAt: state.updatedAt,
    workflow: state.workflow,
    ui: state.ui,
    document: state.document,
    unsaved: state.unsaved,
    tempCalc: state.tempCalc,
    permissions: state.permissions,
  };
}

function addDirty(list, id) {
  return list.includes(id) ? list : [...list, id];
}

function normalizePositions(widgets) {
  return widgets.map((w, idx) => ({ ...w, position: idx }));
}

export const useAppStore = create((set, get) => ({
  ...createInitialSnapshot(),

  // Non-snapshot runtime UI & sync flags
  isHydrated: false,
  recoveryBannerMessage: null,
  syncStatus: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online',
  simulateOffline: false,
  outboxCount: 0,
  lastSyncedAt: null,
  lastSyncedHash: '',
  syncError: null,
  conflictServerSnapshot: null,
  conflictState: null,
  syncLog: [],

  initDocument: ({ userId, docId, title, template, role }) => {
    const initial = createInitialSnapshot({ userId, docId, title, template, role });
    set({
      ...initial,
      isHydrated: true,
      recoveryBannerMessage: null,
      lastSyncedHash: '',
      syncError: null,
      conflictServerSnapshot: null,
      conflictState: null,
      outboxCount: 0,
    });
  },

  hydrateSnapshot: (snapshot, message = null) => {
    if (!snapshot) return;
    set((state) => ({
      ...createInitialSnapshot({
        userId: snapshot.userId || state.userId,
        docId: snapshot.docId || state.docId,
        role: snapshot.permissions?.role || state.permissions.role,
      }),
      ...snapshot,
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      permissions: {
        role: state.permissions?.role || snapshot.permissions?.role || 'editor',
      },
      isHydrated: true,
      recoveryBannerMessage: message,
      syncError: null,
      conflictServerSnapshot: null,
      conflictState: null,
    }));
  },

  setServerVersion: (version) =>
    set({
      version,
      lastSyncedAt: new Date().toISOString(),
    }),

  setSyncState: (patch) => set(patch),

  toggleSimulateOffline: () =>
    set((state) => ({
      simulateOffline: !state.simulateOffline,
    })),

  addSyncLog: (type, message) =>
    set((state) => {
      const entry = {
        id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        time: new Date().toISOString(),
        type,
        message,
      };
      return {
        syncLog: [entry, ...state.syncLog].slice(0, 20),
      };
    }),

  dismissRecoveryBanner: () => set({ recoveryBannerMessage: null }),

  // Workflow navigation
  setStep: (step) => {
    const clamped = Math.max(1, Math.min(3, Number(step)));
    set((state) => {
      const completed = new Set(state.workflow.completedSteps);
      if (clamped > state.workflow.step) {
        completed.add(state.workflow.step);
      }
      return {
        updatedAt: new Date().toISOString(),
        workflow: {
          step: clamped,
          completedSteps: Array.from(completed).sort(),
        },
      };
    });
  },

  // UI state
  selectWidget: (widgetId) => {
    set((state) => {
      const panels = state.ui.openPanels.includes('inspector')
        ? state.ui.openPanels
        : [...state.ui.openPanels, 'inspector'];
      return {
        updatedAt: new Date().toISOString(),
        ui: {
          ...state.ui,
          selectedWidgetId: widgetId,
          openPanels: widgetId ? panels : state.ui.openPanels,
        },
      };
    });
  },

  togglePanel: (panelName) => {
    set((state) => {
      const exists = state.ui.openPanels.includes(panelName);
      const openPanels = exists
        ? state.ui.openPanels.filter((p) => p !== panelName)
        : [...state.ui.openPanels, panelName];
      return {
        updatedAt: new Date().toISOString(),
        ui: { ...state.ui, openPanels },
      };
    });
  },

  setRoute: (route) => {
    set((state) => {
      if (state.ui.route === route) return state;
      return {
        updatedAt: new Date().toISOString(),
        ui: { ...state.ui, route },
      };
    });
  },

  setScrollY: (scrollY) => {
    set((state) => {
      if (Math.abs(state.ui.scrollY - scrollY) < 12) return state;
      return {
        ui: { ...state.ui, scrollY },
      };
    });
  },

  // Step 1: Choose template
  chooseTemplate: (templateKey, advanceToStep2 = true) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;

    const tpl = TEMPLATES[templateKey] || TEMPLATES.blank;
    const widgets = tpl.buildWidgets();
    const now = new Date().toISOString();

    set({
      updatedAt: now,
      document: {
        ...state.document,
        template: tpl.id,
        widgets,
      },
      workflow: {
        step: advanceToStep2 ? 2 : state.workflow.step,
        completedSteps: Array.from(new Set([...state.workflow.completedSteps, 1])).sort(),
      },
      ui: {
        ...state.ui,
        selectedWidgetId: widgets[0]?.id || null,
      },
      unsaved: {
        ...state.unsaved,
        dirtyWidgetIds: widgets.map((w) => w.id),
      },
      tempCalc: {
        inputs: [],
        op: state.tempCalc.op || 'sum',
        result: null,
      },
    });
  },

  updateDocumentTitle: (title) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    set({
      updatedAt: new Date().toISOString(),
      document: { ...state.document, title },
    });
  },

  // Step 2: Widget configuration
  addWidget: (type) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    const widget = createWidget({
      type,
      position: state.document.widgets.length,
    });
    set({
      updatedAt: new Date().toISOString(),
      document: {
        ...state.document,
        widgets: [...state.document.widgets, widget],
      },
      ui: {
        ...state.ui,
        selectedWidgetId: widget.id,
        openPanels: state.ui.openPanels.includes('inspector')
          ? state.ui.openPanels
          : [...state.ui.openPanels, 'inspector'],
      },
      unsaved: {
        ...state.unsaved,
        dirtyWidgetIds: addDirty(state.unsaved.dirtyWidgetIds, widget.id),
      },
    });
  },

  updateWidget: (widgetId, patch) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    const now = new Date().toISOString();
    const widgets = state.document.widgets.map((w) => {
      if (w.id !== widgetId) return w;
      return {
        ...w,
        ...patch,
        config: patch.config ? { ...w.config, ...patch.config } : w.config,
        widgetVersion: (w.widgetVersion || 1) + 1,
        updatedAt: now,
      };
    });

    set({
      updatedAt: now,
      document: { ...state.document, widgets },
      unsaved: {
        ...state.unsaved,
        dirtyWidgetIds: addDirty(state.unsaved.dirtyWidgetIds, widgetId),
      },
    });
  },

  removeWidget: (widgetId) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    const now = new Date().toISOString();
    const filtered = normalizePositions(
      state.document.widgets.filter((w) => w.id !== widgetId)
    );
    const nextSelected =
      state.ui.selectedWidgetId === widgetId
        ? filtered[0]?.id || null
        : state.ui.selectedWidgetId;

    set({
      updatedAt: now,
      document: { ...state.document, widgets: filtered },
      ui: { ...state.ui, selectedWidgetId: nextSelected },
      unsaved: {
        ...state.unsaved,
        dirtyWidgetIds: state.unsaved.dirtyWidgetIds.filter((id) => id !== widgetId),
      },
      tempCalc: {
        ...state.tempCalc,
        inputs: state.tempCalc.inputs.filter((id) => id !== widgetId),
      },
    });
  },

  reorderWidgets: (fromIndex, toIndex) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= state.document.widgets.length ||
      toIndex >= state.document.widgets.length
    ) {
      return;
    }

    const now = new Date().toISOString();
    const copy = [...state.document.widgets];
    const [moved] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, moved);
    const normalized = normalizePositions(copy).map((w) =>
      w.id === moved.id
        ? { ...w, widgetVersion: (w.widgetVersion || 1) + 1, updatedAt: now }
        : w
    );

    set({
      updatedAt: now,
      document: { ...state.document, widgets: normalized },
      unsaved: {
        ...state.unsaved,
        dirtyWidgetIds: addDirty(state.unsaved.dirtyWidgetIds, moved.id),
      },
    });
  },

  // Temporary calculation feature (unsaved working state)
  toggleTempCalcInput: (widgetId) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    const exists = state.tempCalc.inputs.includes(widgetId);
    const inputs = exists
      ? state.tempCalc.inputs.filter((id) => id !== widgetId)
      : [...state.tempCalc.inputs, widgetId];
    set({
      updatedAt: new Date().toISOString(),
      tempCalc: { ...state.tempCalc, inputs },
    });
  },

  setTempCalcOp: (op) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    set({
      updatedAt: new Date().toISOString(),
      tempCalc: { ...state.tempCalc, op },
    });
  },

  computeTempCalc: () => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    const selectedWidgets = state.document.widgets.filter((w) =>
      state.tempCalc.inputs.includes(w.id)
    );
    if (selectedWidgets.length === 0) {
      set({
        updatedAt: new Date().toISOString(),
        tempCalc: { ...state.tempCalc, result: null },
      });
      return;
    }

    const breakdown = selectedWidgets.map((w) => ({
      id: w.id,
      title: w.title,
      total: Number(getWidgetNumericTotal(w).toFixed(2)),
    }));
    const sum = breakdown.reduce((acc, item) => acc + item.total, 0);
    const op = state.tempCalc.op === 'avg' ? 'avg' : 'sum';
    const value = op === 'avg' ? sum / breakdown.length : sum;

    set({
      updatedAt: new Date().toISOString(),
      tempCalc: {
        ...state.tempCalc,
        result: {
          op,
          value: Number(value.toFixed(2)),
          breakdown,
          computedAt: new Date().toISOString(),
        },
      },
    });
  },

  // Step 3: Unfinished workflow & publish actions
  startPublish: () => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    const hasPending = state.unsaved.pendingActions.some((a) => a.type === 'publish_confirm');
    if (hasPending) return;
    set({
      updatedAt: new Date().toISOString(),
      unsaved: {
        ...state.unsaved,
        pendingActions: [
          ...state.unsaved.pendingActions,
          {
            id: `act_${Date.now().toString(36)}`,
            type: 'publish_confirm',
            label: 'Publish started — awaiting final confirmation',
            startedAt: new Date().toISOString(),
          },
        ],
      },
    });
  },

  confirmPublish: () => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    set({
      updatedAt: new Date().toISOString(),
      workflow: {
        step: 3,
        completedSteps: [1, 2, 3],
      },
      unsaved: {
        dirtyWidgetIds: [],
        pendingActions: state.unsaved.pendingActions.filter(
          (a) => a.type !== 'publish_confirm'
        ),
      },
    });
  },

  cancelPendingAction: (actionId) => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    set({
      updatedAt: new Date().toISOString(),
      unsaved: {
        ...state.unsaved,
        pendingActions: state.unsaved.pendingActions.filter((a) => a.id !== actionId),
      },
    });
  },

  markSavedLocalOnly: () => {
    const state = get();
    if (state.permissions.role === 'viewer') return;
    set({
      updatedAt: new Date().toISOString(),
      unsaved: {
        ...state.unsaved,
        dirtyWidgetIds: [],
      },
    });
  },
}));
