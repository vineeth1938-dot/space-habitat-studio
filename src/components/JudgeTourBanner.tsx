import { ArrowLeft, ArrowRight, Sparkles, X } from 'lucide-react';
import { JudgeTourStep, useHabitatStore } from '../store/habitatStore';

const TOUR_STEPS: Array<{ step: JudgeTourStep; title: string; summary: string }> = [
  { step: 0, title: '2D CAD', summary: 'Start with the example floor plan and review crew size, mission length and layout warnings.' },
  { step: 6, title: 'Budget Builder', summary: 'Set a budget and preview a design. Apply it or close the builder to continue.' },
  { step: 7, title: 'Materials', summary: 'Review the design’s materials, launch assumptions and bill of materials before optimizing.' },
  { step: 1, title: 'Auto-Optimize', summary: 'Apply a modeled improvement and see how the checks change.' },
  { step: 4, title: '3D Walk', summary: 'Walk through the same habitat at crew eye level.' },
  { step: 5, title: 'Split view', summary: 'Inspect the 2D layout and 3D cabin together.' },
  { step: 8, title: 'Failure drill', summary: 'Simulate a life-support fan failure and inspect the modeled ventilation warnings.' },
  { step: 2, title: 'Solar storm', summary: 'Inspect modeled shelter access and radiation shielding for an X10 scenario.' },
  { step: 3, title: 'Compare & export', summary: 'Compare the baseline with the current layout and download the full PDF or PNG report.' },
];

export function JudgeTourBanner() {
  const active = useHabitatStore((state) => state.judgeTourActive);
  const step = useHabitatStore((state) => state.judgeTourStep);
  const setJudgeTour = useHabitatStore((state) => state.setJudgeTour);
  const runStep = useHabitatStore((state) => state.runJudgeTourStep);
  if (!active) return null;

  const index = TOUR_STEPS.findIndex((item) => item.step === step);
  const current = TOUR_STEPS[index];
  const previous = TOUR_STEPS[index - 1];
  const next = TOUR_STEPS[index + 1];

  return (
    <nav aria-label="Demo tour" className="z-10 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950">
      <label className="flex items-center gap-2 font-semibold">
        <Sparkles className="size-4" aria-hidden="true" />
        <span>Demo tour</span>
        <select aria-label="Tour step" value={step}
          onChange={(event) => {
            const item = TOUR_STEPS.find(({ step }) => String(step) === event.currentTarget.value);
            if (item) runStep(item.step);
          }}
          className="rounded-md border border-sky-200 bg-white px-2 py-1.5">
          {TOUR_STEPS.map((item, i) => <option key={item.step} value={item.step}>{i + 1}/{TOUR_STEPS.length} · {item.title}</option>)}
        </select>
      </label>
      <p className="order-last basis-full text-sky-900 sm:order-none sm:basis-auto sm:flex-1">{current.summary}</p>
      <div className="ml-auto flex items-center gap-2">
        <button type="button" aria-label="Previous tour step" disabled={!previous}
          onClick={() => previous && runStep(previous.step)}
          className="rounded-md border border-sky-200 bg-white p-1.5 disabled:opacity-40">
          <ArrowLeft className="size-4" aria-hidden="true" />
        </button>
        {next ? (
          <button type="button" onClick={() => runStep(next.step)}
            className="inline-flex items-center gap-1 rounded-md bg-sky-700 px-2.5 py-1.5 font-semibold text-white hover:bg-sky-800">
            Next Step <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        ) : (
          <button type="button" onClick={() => setJudgeTour(false)} className="rounded-md bg-sky-700 px-2.5 py-1.5 font-semibold text-white">Finish tour</button>
        )}
        <button type="button" aria-label="Exit Judge Demo Walkthrough" onClick={() => setJudgeTour(false)} className="rounded-md p-1.5 hover:bg-sky-100">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
