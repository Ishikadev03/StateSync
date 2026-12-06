import React from 'react';
import { Check } from 'lucide-react';

const STEPS = [
  { step: 1, label: 'Choose Template' },
  { step: 2, label: 'Configure Widgets' },
  { step: 3, label: 'Review & Publish' },
];

export function WorkflowStepper({ currentStep, completedSteps = [], onSelectStep }) {
  return (
    <nav aria-label="Workflow steps" className="flex items-center gap-2 sm:gap-4">
      {STEPS.map((item, idx) => {
        const isActive = currentStep === item.step;
        const isDone = completedSteps.includes(item.step) && !isActive;

        return (
          <React.Fragment key={item.step}>
            <button
              type="button"
              onClick={() => onSelectStep(item.step)}
              className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : isDone
                  ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-slate-800/80 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                  isActive
                    ? 'bg-white/20 text-white'
                    : isDone
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-700 text-slate-300'
                }`}
              >
                {isDone ? <Check className="h-3 w-3" /> : item.step}
              </span>
              <span className="hidden sm:inline">{item.label}</span>
            </button>
            {idx < STEPS.length - 1 && (
              <div className="h-px w-4 bg-slate-800 sm:w-6" aria-hidden="true" />
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}
