import React from 'react';
import { Calculator, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore.js';

export function TempCalcPanel({ isViewer }) {
  const widgets = useAppStore((s) => s.document.widgets);
  const tempCalc = useAppStore((s) => s.tempCalc);
  const toggleTempCalcInput = useAppStore((s) => s.toggleTempCalcInput);
  const setTempCalcOp = useAppStore((s) => s.setTempCalcOp);
  const computeTempCalc = useAppStore((s) => s.computeTempCalc);
  const togglePanel = useAppStore((s) => s.togglePanel);

  return (
    <div className="rounded-xl border border-amber-500/30 bg-slate-900/90 p-4 shadow-lg">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-amber-400" />
          <h3 className="text-sm font-semibold text-white">
            Temporary Calculation
          </h3>
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
            Unsaved Scratchpad
          </span>
        </div>
        <button
          type="button"
          onClick={() => togglePanel('tempCalc')}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          title="Close panel"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <p className="mb-3 text-xs text-slate-400">
        Select widgets below to compute a temporary sum or average across their 6-month totals. This scratchpad persists across reloads and devices without publishing.
      </p>

      {widgets.length === 0 ? (
        <p className="text-xs italic text-slate-500">Add widgets first to include them.</p>
      ) : (
        <div className="mb-3 space-y-1.5 max-h-40 overflow-y-auto pr-1">
          {widgets.map((w) => {
            const checked = tempCalc.inputs.includes(w.id);
            return (
              <label
                key={w.id}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer transition ${
                  checked
                    ? 'border-amber-500/50 bg-amber-500/10 text-amber-100'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                } ${isViewer ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <input
                  type="checkbox"
                  disabled={isViewer}
                  checked={checked}
                  onChange={() => toggleTempCalcInput(w.id)}
                  className="accent-amber-500"
                />
                <span className="truncate flex-1">{w.title}</span>
                <span className="text-[10px] uppercase text-slate-500">{w.type}</span>
              </label>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-2">
        <select
          disabled={isViewer}
          value={tempCalc.op || 'sum'}
          onChange={(e) => setTempCalcOp(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 disabled:opacity-50"
        >
          <option value="sum">Sum</option>
          <option value="avg">Average</option>
        </select>

        <button
          type="button"
          disabled={isViewer || tempCalc.inputs.length === 0}
          onClick={computeTempCalc}
          className="flex-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          Compute ({tempCalc.inputs.length})
        </button>
      </div>

      {tempCalc.result && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-slate-950 p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs uppercase tracking-wider text-slate-400">
              {tempCalc.result.op === 'avg' ? 'Average Result' : 'Sum Result'}
            </span>
            <span className="text-lg font-bold text-amber-300">
              {tempCalc.result.value.toLocaleString()}
            </span>
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-400">
            {tempCalc.result.breakdown.map((b) => (
              <div key={b.id} className="flex justify-between">
                <span className="truncate pr-2">{b.title}</span>
                <span className="font-mono text-slate-300">{b.total.toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
