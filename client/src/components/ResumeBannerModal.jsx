import React from 'react';
import { RotateCcw, ArrowRight, Sparkles, AlertTriangle, Laptop } from 'lucide-react';
import { formatResumeMessage } from '../utils/resume.js';

export function ResumeBannerModal({
  offer,
  onResume,
  onStartFresh,
  asModal = false,
}) {
  if (!offer) return null;

  const message = formatResumeMessage(offer);
  const pendingActions = offer.pendingActions || [];

  const card = (
    <div className="w-full max-w-2xl rounded-2xl border border-indigo-500/50 bg-slate-900/95 p-5 shadow-2xl shadow-indigo-950/50">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30">
          {offer.isCrossDevice ? (
            <Laptop className="h-5 w-5" />
          ) : (
            <RotateCcw className="h-5 w-5" />
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
              <Sparkles className="h-3 w-3" />
              {offer.isCrossDevice ? 'Cross-Device Recovery' : 'Session Recovery'}
            </span>
            <span className="text-[11px] text-slate-400">
              Source: {offer.source === 'server' ? 'Synced Cloud State' : 'Local IndexedDB'}
            </span>
          </div>

          <p className="text-sm font-medium text-white leading-relaxed">{message}</p>

          <div className="flex flex-wrap gap-2 text-[11px] text-slate-300">
            <span className="rounded bg-slate-800 px-2 py-0.5">
              Widgets: {offer.snapshot?.document?.widgets?.length || 0}
            </span>
            {offer.snapshot?.ui?.selectedWidgetId && (
              <span className="rounded bg-slate-800 px-2 py-0.5">
                Selected widget preserved
              </span>
            )}
            {offer.snapshot?.tempCalc?.result && (
              <span className="rounded bg-amber-500/15 text-amber-200 px-2 py-0.5">
                Temp calc: {offer.snapshot.tempCalc.result.value}
              </span>
            )}
          </div>

          {pendingActions.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span>
                Pending partial action: <strong>{pendingActions[0].label}</strong> — you can continue or cancel it upon resuming.
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => onStartFresh(offer)}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition"
            >
              Start fresh
            </button>
            <button
              type="button"
              onClick={() => onResume(offer)}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition shadow-lg shadow-indigo-600/20"
            >
              Resume
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (asModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
        {card}
      </div>
    );
  }

  return <div className="flex justify-center">{card}</div>;
}
