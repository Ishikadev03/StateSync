import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Laptop, RefreshCw, Server, X } from 'lucide-react';
import { DATASETS } from '../utils/templates.js';

function WidgetPreviewCard({ widget, label, icon: Icon, accentClass, emptyText }) {
  return (
    <div className={`rounded-xl border p-3.5 bg-slate-950/80 ${accentClass}`}>
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider">
        <Icon className="h-3.5 w-3.5" />
        <span>{label}</span>
      </div>
      {!widget ? (
        <div className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-xs italic text-slate-400">
          {emptyText || 'Deleted on this side'}
        </div>
      ) : (
        <div className="space-y-1.5 text-xs">
          <div className="font-semibold text-white">{widget.title}</div>
          <div className="flex flex-wrap gap-2 text-[11px] text-slate-400">
            <span className="rounded bg-slate-800 px-2 py-0.5 capitalize">
              Type: {widget.type}
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5">
              Series:{' '}
              {DATASETS[widget.config?.datasetKey]?.label ||
                widget.config?.datasetKey ||
                'revenue'}
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5">
              v{widget.widgetVersion || 1}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function ResolveConflictsModal({
  conflictState,
  onResolve,
  onDismiss,
  resolving,
  error,
}) {
  const conflicts = conflictState?.mergeResult?.conflicts || [];
  const serverDevice =
    conflictState?.serverSnapshot?.deviceName || 'another device';
  const [choices, setChoices] = useState({});

  const conflictSignature = conflicts.map((c) => c.widgetId).join(',');
  useEffect(() => {
    setChoices({});
  }, [conflictSignature, conflictState?.serverSnapshot?.version]);

  if (!conflictState || conflicts.length === 0) return null;

  const allChosen = conflicts.every((c) => Boolean(choices[c.widgetId]));

  function setChoice(widgetId, choice) {
    setChoices((prev) => ({ ...prev, [widgetId]: choice }));
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl border border-rose-500/40 bg-slate-900 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400 border border-rose-500/30">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Resolve Conflicts</h2>
              <p className="text-xs text-slate-400">
                Your local edits collided with changes synced from{' '}
                <span className="text-slate-200 font-medium">{serverDevice}</span> (server v
                {conflictState.serverSnapshot?.version}). Choose how to resolve each conflicting widget below.
              </p>
            </div>
          </div>

          {onDismiss && (
            <button
              type="button"
              disabled={resolving}
              onClick={onDismiss}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
              title="Close and resolve later"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {conflicts.map((conflict) => {
            const selected = choices[conflict.widgetId];
            return (
              <div
                key={conflict.widgetId}
                className="rounded-xl border border-slate-800 bg-slate-950/50 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-white">
                    Widget:{' '}
                    <span className="text-indigo-300">
                      {conflict.mine?.title || conflict.theirs?.title || conflict.widgetId}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {conflict.conflictingFields.map((field) => (
                      <span
                        key={field}
                        className="rounded bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-rose-300"
                      >
                        Conflict: {field}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Side-by-side preview */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <WidgetPreviewCard
                    widget={conflict.mine}
                    label="Mine (This Device)"
                    icon={Laptop}
                    accentClass="border-indigo-500/40 text-indigo-300"
                    emptyText="Deleted on this device"
                  />
                  <WidgetPreviewCard
                    widget={conflict.theirs}
                    label={`Theirs (${serverDevice})`}
                    icon={Server}
                    accentClass="border-amber-500/40 text-amber-300"
                    emptyText="Deleted on server"
                  />
                </div>

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => setChoice(conflict.widgetId, 'mine')}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      selected === 'mine'
                        ? 'border-indigo-500 bg-indigo-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-indigo-500/60'
                    }`}
                  >
                    {selected === 'mine' && <Check className="h-3.5 w-3.5" />}
                    Keep mine
                  </button>

                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => setChoice(conflict.widgetId, 'theirs')}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      selected === 'theirs'
                        ? 'border-amber-500 bg-amber-500 text-slate-950 font-semibold'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-amber-500/60'
                    }`}
                  >
                    {selected === 'theirs' && <Check className="h-3.5 w-3.5" />}
                    Keep theirs
                  </button>

                  {conflict.mine && conflict.theirs && (
                    <button
                      type="button"
                      disabled={resolving}
                      onClick={() => setChoice(conflict.widgetId, 'both')}
                      className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        selected === 'both'
                          ? 'border-emerald-500 bg-emerald-500 text-slate-950 font-semibold'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-emerald-500/60'
                      }`}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Keep both (duplicate)
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <div className="mx-5 mb-3 flex items-center justify-between gap-3 rounded-xl border border-rose-500/50 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
            <button
              type="button"
              disabled={!allChosen || resolving}
              onClick={() => onResolve(choices)}
              className="flex items-center gap-1 rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-400 shrink-0 disabled:opacity-40"
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </button>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-slate-800 px-5 py-4">
          <span className="text-xs text-slate-400">
            {allChosen
              ? 'All conflicts resolved. Ready to sync.'
              : `Select a resolution for all ${conflicts.length} widget(s).`}
          </span>
          <div className="flex items-center gap-2">
            {onDismiss && (
              <button
                type="button"
                disabled={resolving}
                onClick={onDismiss}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
              >
                Close
              </button>
            )}
            <button
              type="button"
              disabled={!allChosen || resolving}
              onClick={() => onResolve(choices)}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              {resolving
                ? 'Syncing merged state...'
                : error
                ? 'Retry Apply & Sync'
                : 'Apply & Sync Resolved State'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
