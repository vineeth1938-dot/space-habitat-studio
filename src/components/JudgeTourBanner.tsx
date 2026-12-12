import React from 'react';
import { ArrowRight, CheckCircle2, Download, Sparkles, X } from 'lucide-react';
import { useHabitatStore } from '../store/habitatStore';

const TOUR_STEPS: Array<{
  step: 0 | 1 | 2 | 3;
  shortTitle: string;
  summary: string;
}> = [
  {
    step: 0,
    shortTitle: '1. Faulty Baseline',
    summary:
      'Inspect Exercise sleep noise, Hygiene-Galley bio-risk, 90° 0g rack skew & blocked A* corridor.',
  },
  {
    step: 1,
    shortTitle: '2. Auto-Optimize',
    summary:
      'Simulated Annealing (<250ms) clears central egress, aligns 0g racks, isolates noise & couples Water-Wall shielding.',
  },
  {
    step: 2,
    shortTitle: '3. X10 Solar Storm',
    summary:
      'Stress-test shelter transit time & HDPE/water-wall mSv attenuation under an extreme S4 / X10 proton storm.',
  },
  {
    step: 3,
    shortTitle: '4. Compare & Export',
    summary:
      'Verify side-by-side trade-study deltas (Before vs Optimized) and export the printable NASA-STD-3001 report.',
  },
];

export const JudgeTourBanner: React.FC = () => {
  const {
    judgeTourActive,
    judgeTourStep,
    setJudgeTour,
    runJudgeTourStep,
    setAuditModalOpen,
  } = useHabitatStore();

  if (!judgeTourActive) return null;

  const current = TOUR_STEPS[judgeTourStep];
  const isLast = judgeTourStep === 3;

  return (
    <div className="shrink-0 bg-sky-50/90 backdrop-blur-md border-b border-sky-200 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs select-none z-10">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-600/12 border border-sky-300 text-sky-900 font-semibold text-[11px]">
          <Sparkles className="w-3 h-3 text-sky-700" />
          <span>Demo Tour</span>
        </span>

        <div className="flex items-center gap-1 flex-wrap">
          {TOUR_STEPS.map((item) => {
            const active = item.step === judgeTourStep;
            const done = item.step < judgeTourStep;
            return (
              <button
                key={item.step}
                type="button"
                onClick={() => runJudgeTourStep(item.step)}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-600 text-white border-sky-700 shadow-xs'
                    : done
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {done && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                <span>{item.shortTitle}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-2 ml-auto">
        <span className="text-[11px] text-[var(--text-secondary)] hidden 2xl:inline max-w-md truncate">
          {current.summary}
        </span>

        {!isLast ? (
          <button
            type="button"
            onClick={() => runJudgeTourStep((judgeTourStep + 1) as 0 | 1 | 2 | 3)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-600 hover:bg-sky-700 text-white font-semibold text-[11px] cursor-pointer transition-colors"
          >
            <span>Next Step</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setAuditModalOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] cursor-pointer transition-colors"
          >
            <Download className="w-3 h-3" />
            <span>Export Audit Report</span>
          </button>
        )}

        <button
          type="button"
          aria-label="Exit Judge Demo Walkthrough"
          onClick={() => setJudgeTour(false)}
          className="p-1 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-sky-100 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
