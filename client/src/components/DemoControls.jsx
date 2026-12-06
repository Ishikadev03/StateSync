import React, { useState } from 'react';
import { Sliders, WifiOff, Wifi, ChevronDown, ChevronUp, ScrollText } from 'lucide-react';
import { useAppStore } from '../store/useAppStore.js';

export function DemoControls() {
  const [open, setOpen] = useState(true);
  const [showLog, setShowLog] = useState(false);

  const simulateOffline = useAppStore((s) => s.simulateOffline);
  const toggleSimulateOffline = useAppStore((s) => s.toggleSimulateOffline);
  const outboxCount = useAppStore((s) => s.outboxCount);
  const syncLog = useAppStore((s) => s.syncLog);

  return (
    <div className="fixed bottom-4 right-4 z-40 w-72 rounded-xl border border-slate-700 bg-slate-900/95 shadow-2xl backdrop-blur">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-white"
      >
        <span className="flex items-center gap-2">
          <Sliders className="h-3.5 w-3.5 text-indigo-400" />
          Demo Controls
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-800 p-3 space-y-2.5">
          <button
            type="button"
            onClick={toggleSimulateOffline}
            className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium transition ${
              simulateOffline
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-slate-600'
            }`}
          >
            <span className="flex items-center gap-2">
              {simulateOffline ? (
                <WifiOff className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
              )}
              Simulate offline
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                simulateOffline
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {simulateOffline ? 'ON' : 'OFF'}
            </span>
          </button>

          <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
            <span>Outbox queue:</span>
            <span className="font-mono text-slate-200">{outboxCount} pending</span>
          </div>

          <button
            type="button"
            onClick={() => setShowLog((v) => !v)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-[11px] text-slate-300 hover:border-slate-700"
          >
            <span className="flex items-center gap-1.5">
              <ScrollText className="h-3 w-3 text-indigo-400" />
              Show sync log ({syncLog.length})
            </span>
            <span>{showLog ? 'Hide' : 'View'}</span>
          </button>

          {showLog && (
            <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2 space-y-1 text-[10px]">
              {syncLog.length === 0 ? (
                <div className="text-slate-500 italic">No sync events yet.</div>
              ) : (
                syncLog.map((entry) => (
                  <div key={entry.id} className="flex gap-1.5 leading-tight">
                    <span className="text-slate-500 font-mono shrink-0">
                      {new Date(entry.time).toLocaleTimeString([], {
                        hour12: false,
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                    <span className="uppercase font-semibold text-indigo-300 shrink-0">
                      [{entry.type}]
                    </span>
                    <span className="text-slate-300 break-words">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
