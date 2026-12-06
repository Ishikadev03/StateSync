import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  LineChart as LineChartIcon,
  Hash,
  Table2,
  Trash2,
  ArrowUp,
  ArrowDown,
  Calculator,
  SlidersHorizontal,
  CheckCircle2,
  AlertTriangle,
  HardDrive,
  X,
  GripVertical,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore.js';
import { DATASETS, TEMPLATES } from '../utils/templates.js';
import { apiRequest } from '../utils/api.js';
import {
  clearLastActiveSession,
  clearLocalSnapshot,
  loadLocalSnapshot,
  saveBaseSnapshot,
  saveLocalSnapshot,
  startLocalPersistence,
} from '../sync/persistence.js';
import {
  pullLatestFromServer,
  resolveAndPushConflict,
  startSyncEngine,
} from '../sync/syncEngine.js';
import { getDeviceId } from '../utils/device.js';
import { evaluateResumeCandidate } from '../utils/resume.js';
import { WidgetRenderer } from '../components/WidgetRenderer.jsx';
import { WorkflowStepper } from '../components/WorkflowStepper.jsx';
import { TempCalcPanel } from '../components/TempCalcPanel.jsx';
import { SyncStatusBadge } from '../components/SyncStatusBadge.jsx';
import { DemoControls } from '../components/DemoControls.jsx';
import { ResumeBannerModal } from '../components/ResumeBannerModal.jsx';
import { ResolveConflictsModal } from '../components/ResolveConflictsModal.jsx';

export function EditorPage({ user }) {
  const { docId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const state = useAppStore();
  const isViewer = state.permissions.role === 'viewer';
  const [localSavedAt, setLocalSavedAt] = useState(null);
  const [dragIndex, setDragIndex] = useState(null);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [crossDeviceOffer, setCrossDeviceOffer] = useState(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [resolveError, setResolveError] = useState('');
  const [conflictModalDismissed, setConflictModalDismissed] = useState(false);
  const scrollRestoredRef = useRef(false);
  const syncHandleRef = useRef(null);

  // Load doc metadata + hydrate from IndexedDB or cross-device server snapshot
  useEffect(() => {
    let cancelled = false;
    scrollRestoredRef.current = false;

    async function init() {
      setLoadingDoc(true);
      setLoadError('');
      setCrossDeviceOffer(null);
      try {
        const resumedSnapshot = location.state?.resumedSnapshot || null;
        if (resumedSnapshot && resumedSnapshot.docId === docId) {
          await saveLocalSnapshot({ ...resumedSnapshot, userId: user.userId });
          if (resumedSnapshot.version > 0) {
            await saveBaseSnapshot(user.userId, docId, resumedSnapshot);
          }
          if (cancelled) return;
          useAppStore.getState().hydrateSnapshot(
            {
              ...resumedSnapshot,
              ui: { ...resumedSnapshot.ui, route: `/editor/${docId}` },
              permissions: { role: user.role },
            },
            `Resumed working state from ${resumedSnapshot.deviceName || 'previous session'} (Step ${
              resumedSnapshot.workflow?.step || 1
            })`
          );
          setLoadingDoc(false);
          return;
        }

        const localSnap = await loadLocalSnapshot(user.userId, docId);
        let docMeta = location.state?.docMeta || null;
        let serverSnap = null;

        if (!useAppStore.getState().simulateOffline) {
          try {
            const [listRes, latestRes] = await Promise.all([
              docMeta ? Promise.resolve(null) : apiRequest('/api/docs'),
              pullLatestFromServer(docId).catch(() => ({ snapshot: null })),
            ]);
            if (listRes?.docs) {
              docMeta = listRes.docs.find((d) => d.docId === docId) || null;
            }
            serverSnap = latestRes?.snapshot || null;
          } catch {
            // Offline or server unreachable
          }
        }

        if (cancelled) return;

        const candidate = evaluateResumeCandidate({
          localSnapshot: localSnap,
          serverSnapshot: serverSnap,
          currentDeviceId: getDeviceId(),
        });

        if (localSnap) {
          const msg = `Restored local working state (Step ${localSnap.workflow?.step || 1}, ${
            localSnap.unsaved?.dirtyWidgetIds?.length || 0
          } unsaved edit(s))`;
          useAppStore.getState().hydrateSnapshot(
            {
              ...localSnap,
              ui: {
                ...localSnap.ui,
                route: `/editor/${docId}`,
              },
              permissions: { role: user.role },
            },
            msg
          );
          if (candidate?.isCrossDevice && candidate.source === 'server') {
            setCrossDeviceOffer(candidate);
          }
        } else if (serverSnap) {
          await saveBaseSnapshot(user.userId, docId, serverSnap);
          if (candidate?.isCrossDevice && user.role === 'editor') {
            // Initialize base view and prompt user to Resume or Start fresh
            useAppStore.getState().initDocument({
              userId: user.userId,
              docId,
              title: docMeta?.title || serverSnap.document?.title || 'Untitled Dashboard',
              template: docMeta?.template || serverSnap.document?.template || 'blank',
              role: user.role,
            });
            useAppStore.getState().setServerVersion(serverSnap.version);
            setCrossDeviceOffer(candidate);
          } else {
            useAppStore.getState().hydrateSnapshot(
              {
                ...serverSnap,
                ui: {
                  ...serverSnap.ui,
                  route: `/editor/${docId}`,
                },
                permissions: { role: user.role },
              },
              `Synced latest state (v${serverSnap.version}) from server`
            );
          }
        } else if (docMeta) {
          useAppStore.getState().initDocument({
            userId: user.userId,
            docId,
            title: docMeta.title,
            template: docMeta.template || 'blank',
            role: user.role,
          });
        } else {
          setLoadError('Dashboard not found');
        }
      } catch (err) {
        if (!cancelled) setLoadError(err.message || 'Failed to load editor');
      } finally {
        if (!cancelled) setLoadingDoc(false);
      }
    }

    init();
    return () => {
      cancelled = true;
    };
  }, [docId, user.userId, user.role, location.state]);

  // Start debounced (500ms) IndexedDB persistence, sync engine, + scroll tracking
  useEffect(() => {
    if (!state.isHydrated) return;

    const stopPersistence = startLocalPersistence((snap) => {
      setLocalSavedAt(snap.updatedAt);
    });

    const stopSync = startSyncEngine({
      userId: user.userId,
      docId,
      onRemoteSnapshot: (serverSnap) => {
        useAppStore
          .getState()
          .hydrateSnapshot(
            {
              ...serverSnap,
              ui: { ...serverSnap.ui, route: `/editor/${docId}` },
              permissions: { role: user.role },
            },
            `Synced v${serverSnap.version} from ${serverSnap.deviceName || 'another device'}`
          );
      },
    });
    syncHandleRef.current = stopSync;

    if (!scrollRestoredRef.current && state.ui.scrollY > 0) {
      scrollRestoredRef.current = true;
      requestAnimationFrame(() => {
        window.scrollTo({ top: state.ui.scrollY, behavior: 'auto' });
      });
    } else {
      scrollRestoredRef.current = true;
    }

    let scrollTimer = null;
    const onScroll = () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        useAppStore.getState().setScrollY(window.scrollY);
      }, 200);
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      stopPersistence();
      stopSync();
      syncHandleRef.current = null;
      if (scrollTimer) clearTimeout(scrollTimer);
      window.removeEventListener('scroll', onScroll);
    };
  }, [state.isHydrated, docId, user.userId]);

  const selectedWidget =
    state.document.widgets.find((w) => w.id === state.ui.selectedWidgetId) || null;
  const isInspectorOpen = state.ui.openPanels.includes('inspector');
  const isTempCalcOpen = state.ui.openPanels.includes('tempCalc');
  const pendingPublish = state.unsaved.pendingActions.find(
    (a) => a.type === 'publish_confirm'
  );

  async function handleResumeCrossDevice(offer) {
    await saveBaseSnapshot(user.userId, docId, offer.snapshot);
    await saveLocalSnapshot({ ...offer.snapshot, userId: user.userId });
    useAppStore.getState().hydrateSnapshot(
      {
        ...offer.snapshot,
        ui: { ...offer.snapshot.ui, route: `/editor/${docId}` },
        permissions: { role: user.role },
      },
      `Resumed working state from ${offer.deviceName} (v${offer.snapshot.version || 0})`
    );
    if (offer.snapshot?.ui?.scrollY > 0) {
      requestAnimationFrame(() => {
        window.scrollTo({ top: offer.snapshot.ui.scrollY, behavior: 'auto' });
      });
    }
    setCrossDeviceOffer(null);
  }

  async function handleStartFreshCrossDevice(offer) {
    await clearLocalSnapshot(user.userId, docId);
    useAppStore.getState().initDocument({
      userId: user.userId,
      docId,
      title: offer.docName,
      template: offer.snapshot?.document?.template || 'blank',
      role: user.role,
    });
    if (offer.snapshot?.version > 0) {
      useAppStore.getState().setServerVersion(offer.snapshot.version);
    }
    setCrossDeviceOffer(null);
  }

  useEffect(() => {
    if (state.conflictState) {
      setConflictModalDismissed(false);
      setResolveError('');
    }
  }, [state.conflictState]);

  async function handleResolveConflicts(choices) {
    setResolvingConflict(true);
    setResolveError('');
    try {
      await resolveAndPushConflict(user.userId, docId, choices);
      setConflictModalDismissed(false);
    } catch (err) {
      setResolveError(err?.message || 'Failed to sync resolved state');
    } finally {
      setResolvingConflict(false);
    }
  }

  async function handleExitToDashboards() {
    await clearLastActiveSession(user.userId);
    navigate('/');
  }

  if (loadingDoc) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-sm text-slate-400">
        Restoring working state...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center gap-4 p-4 text-center">
        <p className="text-sm text-rose-300">{loadError}</p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
        >
          Back to Dashboards
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-20">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleExitToDashboards}
              className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white transition"
              title="Back to dashboards"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <input
                type="text"
                disabled={isViewer}
                value={state.document.title}
                onChange={(e) => state.updateDocumentTitle(e.target.value)}
                className="w-44 sm:w-64 truncate rounded bg-transparent px-1.5 py-0.5 text-sm font-semibold text-white hover:bg-slate-800/60 focus:bg-slate-950 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:hover:bg-transparent"
              />
              <div className="flex items-center gap-2 px-1.5 text-[11px] text-slate-400">
                <span>Role: {state.permissions.role}</span>
                <span>•</span>
                <span>{state.unsaved.dirtyWidgetIds.length} unsaved widget(s)</span>
              </div>
            </div>
          </div>

          <WorkflowStepper
            currentStep={state.workflow.step}
            completedSteps={state.workflow.completedSteps}
            onSelectStep={(step) => state.setStep(step)}
          />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => state.togglePanel('tempCalc')}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                isTempCalcOpen
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Calculator className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Temp Calc</span>
            </button>

            <button
              type="button"
              onClick={() => state.togglePanel('inspector')}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                isInspectorOpen
                  ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Inspector</span>
            </button>

            <SyncStatusBadge
              status={state.syncStatus}
              outboxCount={state.outboxCount}
              version={state.version}
            />

            <div
              title={localSavedAt ? `Local IndexedDB saved at ${localSavedAt}` : 'Local IndexedDB ready'}
              className="hidden sm:flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300"
            >
              <HardDrive className="h-3 w-3 text-slate-400" />
              <span>
                {localSavedAt
                  ? new Date(localSavedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })
                  : 'Local'}
              </span>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 pt-5 sm:px-6 space-y-4">
        {/* Sync Error Alert with manual Retry */}
        {state.syncStatus === 'error' && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/50 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span className="break-words">
                {state.syncError || 'Sync failed due to a server error.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => syncHandleRef.current?.retryNow()}
              className="rounded-lg bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400 shrink-0"
            >
              Retry
            </button>
          </div>
        )}
        {/* Sync Conflict Alert */}
        {state.syncStatus === 'conflict' && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/50 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span>
                Sync conflict detected: server has newer version (v
                {state.conflictServerSnapshot?.version ?? '?'}) than your local base (v
                {state.version}).{resolveError ? ` Error: ${resolveError}` : ''}
              </span>
            </div>
            {state.conflictState && conflictModalDismissed && (
              <button
                type="button"
                onClick={() => setConflictModalDismissed(false)}
                className="rounded-lg bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400 shrink-0"
              >
                Resolve Conflicts
              </button>
            )}
          </div>
        )}
        {/* Recovery Notification Banner */}
        {state.recoveryBannerMessage && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-500/40 bg-indigo-950/50 px-4 py-2.5 text-xs text-indigo-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-indigo-400 shrink-0" />
              <span>{state.recoveryBannerMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => state.dismissRecoveryBanner()}
              className="rounded p-1 hover:bg-indigo-900/60"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Unfinished Partial Workflow Action Banner */}
        {pendingPublish && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-amber-200">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span>
                Unfinished workflow detected: <strong>{pendingPublish.label}</strong>
              </span>
            </div>
            {!isViewer && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => state.cancelPendingAction(pendingPublish.id)}
                  className="rounded-lg border border-slate-700 px-3 py-1 text-slate-300 hover:bg-slate-800"
                >
                  Cancel Action
                </button>
                <button
                  type="button"
                  onClick={() => state.confirmPublish()}
                  className="rounded-lg bg-amber-500 px-3 py-1 font-semibold text-slate-950 hover:bg-amber-400"
                >
                  Confirm & Finish Publish
                </button>
              </div>
            )}
          </div>
        )}

        {/* Viewer Read-only Notice */}
        {isViewer && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
            You are signed in as a <strong>Viewer</strong>. All editing controls are disabled.
          </div>
        )}

        {/* STEP 1: Choose Template */}
        {state.workflow.step === 1 && (
          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-white">
                Step 1: Choose a Dashboard Template
              </h2>
              <p className="text-xs text-slate-400">
                Select a starting layout. Your choice and workflow progress are captured automatically.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              {Object.values(TEMPLATES).map((tpl) => {
                const selected = state.document.template === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={isViewer}
                    onClick={() => state.chooseTemplate(tpl.id, true)}
                    className={`flex flex-col justify-between rounded-xl border p-5 text-left transition ${
                      selected
                        ? 'border-indigo-500 bg-indigo-950/40 ring-1 ring-indigo-500'
                        : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                    } disabled:opacity-60 disabled:cursor-not-allowed`}
                  >
                    <div>
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-sm font-semibold text-white">
                          {tpl.name}
                        </span>
                        {selected && (
                          <span className="rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400">{tpl.description}</p>
                    </div>
                    <div className="mt-4 text-xs font-medium text-indigo-400">
                      Use template →
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* STEP 2: Configure Widgets */}
        {state.workflow.step === 2 && (
          <div className="grid gap-5 lg:grid-cols-12">
            <div
              className={`${
                isInspectorOpen || isTempCalcOpen ? 'lg:col-span-8' : 'lg:col-span-12'
              } space-y-4`}
            >
              {/* Add Widget Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-400 mr-1">
                    Add Widget:
                  </span>
                  <button
                    type="button"
                    disabled={isViewer}
                    onClick={() => state.addWidget('bar')}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-500 disabled:opacity-40"
                  >
                    <BarChart3 className="h-3.5 w-3.5 text-indigo-400" /> Bar Chart
                  </button>
                  <button
                    type="button"
                    disabled={isViewer}
                    onClick={() => state.addWidget('line')}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500 disabled:opacity-40"
                  >
                    <LineChartIcon className="h-3.5 w-3.5 text-emerald-400" /> Line Chart
                  </button>
                  <button
                    type="button"
                    disabled={isViewer}
                    onClick={() => state.addWidget('stat')}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-amber-500 disabled:opacity-40"
                  >
                    <Hash className="h-3.5 w-3.5 text-amber-400" /> Stat Card
                  </button>
                  <button
                    type="button"
                    disabled={isViewer}
                    onClick={() => state.addWidget('table')}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-pink-500 disabled:opacity-40"
                  >
                    <Table2 className="h-3.5 w-3.5 text-pink-400" /> Table
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => state.setStep(3)}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  Review & Publish →
                </button>
              </div>

              {/* Widget Grid */}
              {state.document.widgets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-12 text-center text-sm text-slate-400">
                  Your canvas is empty. Use the toolbar above to add widgets.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {state.document.widgets.map((widget, idx) => {
                    const isSelected = state.ui.selectedWidgetId === widget.id;
                    const isDirty = state.unsaved.dirtyWidgetIds.includes(widget.id);

                    return (
                      <div
                        key={widget.id}
                        draggable={!isViewer}
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragIndex !== null && dragIndex !== idx) {
                            state.reorderWidgets(dragIndex, idx);
                          }
                          setDragIndex(null);
                        }}
                        onClick={() => state.selectWidget(widget.id)}
                        className={`group rounded-xl border p-4 cursor-pointer transition ${
                          isSelected
                            ? 'border-indigo-500 bg-slate-900 ring-1 ring-indigo-500/60 shadow-lg shadow-indigo-950/30'
                            : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                        }`}
                      >
                        <div className="mb-3 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {!isViewer && (
                              <GripVertical className="h-4 w-4 text-slate-600 shrink-0 cursor-grab" />
                            )}
                            <h3 className="truncate text-sm font-semibold text-white">
                              {widget.title}
                            </h3>
                            {isDirty && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                                Unsaved
                              </span>
                            )}
                          </div>

                          {!isViewer && (
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => state.reorderWidgets(idx, idx - 1)}
                                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                                title="Move up"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === state.document.widgets.length - 1}
                                onClick={() => state.reorderWidgets(idx, idx + 1)}
                                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                                title="Move down"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => state.removeWidget(widget.id)}
                                className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                                title="Delete widget"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        <WidgetRenderer widget={widget} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Sidebar: Inspector + Temp Calc */}
            {(isInspectorOpen || isTempCalcOpen) && (
              <aside className="lg:col-span-4 space-y-4">
                {isInspectorOpen && (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-4 shadow-lg">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-white">
                        Widget Inspector
                      </h3>
                      <button
                        type="button"
                        onClick={() => state.togglePanel('inspector')}
                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {!selectedWidget ? (
                      <p className="text-xs text-slate-400">
                        Click any widget on the canvas to inspect and edit its properties.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-300">
                            Widget Title
                          </label>
                          <input
                            type="text"
                            disabled={isViewer}
                            value={selectedWidget.title}
                            onChange={(e) =>
                              state.updateWidget(selectedWidget.id, {
                                title: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-300">
                            Widget Type
                          </label>
                          <select
                            disabled={isViewer}
                            value={selectedWidget.type}
                            onChange={(e) =>
                              state.updateWidget(selectedWidget.id, {
                                type: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                          >
                            <option value="bar">Bar Chart</option>
                            <option value="line">Line Chart</option>
                            <option value="stat">Stat Card</option>
                            <option value="table">Data Table</option>
                          </select>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-300">
                            Dataset Series
                          </label>
                          <select
                            disabled={isViewer}
                            value={selectedWidget.config?.datasetKey || 'revenue'}
                            onChange={(e) => {
                              const key = e.target.value;
                              state.updateWidget(selectedWidget.id, {
                                config: {
                                  datasetKey: key,
                                  color: DATASETS[key]?.color || '#6366f1',
                                },
                              });
                            }}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                          >
                            {Object.entries(DATASETS).map(([key, ds]) => (
                              <option key={key} value={key}>
                                {ds.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
                          <span>Widget v{selectedWidget.widgetVersion || 1}</span>
                          <span>ID: {selectedWidget.id.slice(0, 8)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {isTempCalcOpen && <TempCalcPanel isViewer={isViewer} />}
              </aside>
            )}
          </div>
        )}

        {/* STEP 3: Review & Publish */}
        {state.workflow.step === 3 && (
          <section className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/80 p-5">
              <div>
                <h2 className="text-lg font-bold text-white">
                  Step 3: Review & Publish &ldquo;{state.document.title}&rdquo;
                </h2>
                <p className="text-xs text-slate-400">
                  Template: <span className="capitalize text-slate-200">{state.document.template}</span> •{' '}
                  {state.document.widgets.length} widget(s) •{' '}
                  {state.unsaved.dirtyWidgetIds.length} unsaved change(s)
                </p>
              </div>

              {!isViewer && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => state.setStep(2)}
                    className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                  >
                    ← Back to Edit
                  </button>
                  {!pendingPublish ? (
                    <button
                      type="button"
                      onClick={() => state.startPublish()}
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                    >
                      Start Publish
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => state.confirmPublish()}
                      className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                    >
                      Confirm Final Publish
                    </button>
                  )}
                </div>
              )}
            </div>

            {state.tempCalc.result && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 text-xs">
                <span className="font-semibold text-amber-300">
                  Active Temporary Calculation ({state.tempCalc.result.op.toUpperCase()}):
                </span>{' '}
                <span className="font-mono text-white">
                  {state.tempCalc.result.value.toLocaleString()}
                </span>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              {state.document.widgets.map((widget) => (
                <div
                  key={widget.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/70 p-4"
                >
                  <h3 className="mb-3 text-sm font-semibold text-white">{widget.title}</h3>
                  <WidgetRenderer widget={widget} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <DemoControls />

      {crossDeviceOffer && (
        <ResumeBannerModal
          asModal
          offer={crossDeviceOffer}
          onResume={handleResumeCrossDevice}
          onStartFresh={handleStartFreshCrossDevice}
        />
      )}

      {!conflictModalDismissed && (
        <ResolveConflictsModal
          conflictState={state.conflictState}
          onResolve={handleResolveConflicts}
          onDismiss={() => setConflictModalDismissed(true)}
          resolving={resolvingConflict}
          error={resolveError}
        />
      )}
    </div>
  );
}
