import React, { useEffect, useRef, useState } from 'react';
import { Camera, Columns2, Compass, Download, Minus, Plus, Redo2, Undo2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useHabitatStore } from '../store/habitatStore';
import { MaterialsDialog } from './MaterialsDialog';

const buttonStyle = 'inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-white px-2 text-xs font-medium hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-sky-600 disabled:opacity-40 cursor-pointer';
const menuItemStyle = 'block w-full rounded-md px-2 py-2 text-left text-xs font-medium hover:bg-sky-50 focus-visible:outline-sky-600 cursor-pointer';

function MissionNumber({
  label,
  ariaName,
  suffix,
  value,
  min,
  max,
  buttonStep = 1,
  onCommit,
}: {
  label: string;
  ariaName: string;
  suffix: string;
  value: number;
  min: number;
  max: number;
  buttonStep?: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelBlur = useRef(false);

  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
      setDraft(null);
    }
  }, [value]);

  const stepBy = (delta: number) => {
    const base =
      draft !== null && draft.trim() !== '' && Number.isFinite(Number(draft))
        ? Math.round(Number(draft))
        : value;
    const next = Math.max(min, Math.min(max, base + delta));
    setDraft(null);
    if (next !== value) {
      onCommit(next);
    }
  };

  const commitDraftAndClear = () => {
    if (cancelBlur.current) {
      cancelBlur.current = false;
      setDraft(null);
      return;
    }
    if (draft !== null && draft.trim() !== '' && Number.isFinite(Number(draft))) {
      const next = Math.max(min, Math.min(max, Math.round(Number(draft))));
      if (next !== value) onCommit(next);
    }
    setDraft(null);
  };

  return (
    <div className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-[var(--text-secondary)]">
      <label htmlFor={`mission-${label.toLowerCase()}`} className="font-medium">
        {label}
      </label>
      <div className="inline-flex min-h-8 items-stretch overflow-hidden rounded-md border border-[var(--border-subtle)] bg-white shadow-2xs">
        <button
          type="button"
          aria-label={`Decrease ${ariaName}`}
          disabled={value <= min && draft === null}
          onClick={() => stepBy(-buttonStep)}
          className="inline-flex w-7 items-center justify-center border-r border-slate-200 text-slate-700 hover:bg-sky-50 active:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
        >
          <Minus className="h-3 w-3" aria-hidden="true" />
        </button>
        <input
          ref={inputRef}
          id={`mission-${label.toLowerCase()}`}
          aria-label={ariaName}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={draft ?? value}
          onChange={(event) => {
            const raw = event.currentTarget.value;
            setDraft(raw);
            const trimmed = raw.trim();
            if (!trimmed) return;
            const parsed = Number(trimmed);
            if (Number.isFinite(parsed)) {
              const rounded = Math.round(parsed);
              if (rounded >= min && rounded <= max && rounded !== value) {
                onCommit(rounded);
              }
            }
          }}
          onBlur={commitDraftAndClear}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.currentTarget.blur();
            }
            if (event.key === 'Escape') {
              event.stopPropagation();
              cancelBlur.current = true;
              event.currentTarget.blur();
            }
          }}
          className="w-[3.25rem] bg-white px-1 text-center font-mono-telemetry text-xs font-semibold text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-600 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <button
          type="button"
          aria-label={`Increase ${ariaName}`}
          disabled={value >= max && draft === null}
          onClick={() => stepBy(buttonStep)}
          className="inline-flex w-7 items-center justify-center border-l border-slate-200 text-slate-700 hover:bg-sky-50 active:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
      {suffix && <span>{suffix}</span>}
    </div>
  );
}

function ToolbarMenu({ label, children }: { label: string; children: (close: () => void) => React.ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const close = () => {
    if (details.current) details.current.open = false;
    trigger.current?.focus();
  };
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (details.current && event.target instanceof Node && !details.current.contains(event.target)) {
        details.current.open = false;
      }
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
  return (
    <details
      ref={details}
      className="shrink-0 sm:relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && details.current?.open) {
          event.stopPropagation();
          close();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}
    >
      <summary ref={trigger} className={`${buttonStyle} list-none`}>{label}</summary>
      <div className="absolute right-2 top-full z-30 sm:right-0 mt-1 max-h-[65dvh] w-52 max-w-[90vw] overflow-y-auto rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg">
        {children(close)}
      </div>
    </details>
  );
}

export const TopBar: React.FC = () => {
  const {
    crewSize,
    durationDays,
    nhvPerCrewM3,
    requiredNhvPerCrewM3,
    canUndo,
    canRedo,
    activeView,
    budgetCapM,
    estimatedCostM,
    withinBudget,
    viewportMode,
    activeDrill,
    crewScheduleOpen,
    judgeTourActive,
    judgeTourStep,
    updateMission,
    undo,
    redo,
    saveSnapshot,
    setActiveView,
    setViewportMode,
    setAuditModalOpen,
    setBudgetModalOpen,
    setCrewScheduleOpen,
    startDrill,
    endDrill,
    setJudgeTour,
  } = useHabitatStore(
    useShallow((s) => ({
      crewSize: s.mission.crewSize,
      durationDays: s.mission.durationDays,
      nhvPerCrewM3: s.report.nhvPerCrewM3,
      requiredNhvPerCrewM3: s.report.requiredNhvPerCrewM3,
      canUndo: s.past.length > 0,
      canRedo: s.future.length > 0,
      activeView: s.activeView,
      budgetCapM: s.report.costBreakdown.targetBudgetM,
      estimatedCostM: s.report.costBreakdown.totalProgramCostM,
      withinBudget: s.report.costBreakdown.withinBudget,
      viewportMode: s.viewportMode,
      activeDrill: s.activeDrill,
      crewScheduleOpen: s.crewScheduleOpen,
      judgeTourActive: s.judgeTourActive,
      judgeTourStep: s.judgeTourStep,
      updateMission: s.updateMission,
      undo: s.undo,
      redo: s.redo,
      saveSnapshot: s.saveSnapshot,
      setActiveView: s.setActiveView,
      setViewportMode: s.setViewportMode,
      setAuditModalOpen: s.setAuditModalOpen,
      setBudgetModalOpen: s.setBudgetModalOpen,
      setCrewScheduleOpen: s.setCrewScheduleOpen,
      startDrill: s.startDrill,
      endDrill: s.endDrill,
      setJudgeTour: s.setJudgeTour,
    }))
  );

  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const tourShowsMaterials = judgeTourActive && judgeTourStep === 7;
  useEffect(() => {
    if (tourShowsMaterials) setMaterialsOpen(true);
  }, [tourShowsMaterials]);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 1800);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const nhvAdequate = nhvPerCrewM3 >= requiredNhvPerCrewM3;

  const budgetDifferenceM = budgetCapM === null ? 0 : Math.abs(budgetCapM - estimatedCostM);
  const budgetDifference = budgetDifferenceM > 0 && budgetDifferenceM < 0.005
    ? 'Less than $0.01M'
    : `$${budgetDifferenceM.toFixed(2)}M`;

  return (
    <header className="relative z-30 shrink-0 border-b border-[var(--border-subtle)] px-2 py-1.5 frosted-bar lg:px-3">
      <div className="mx-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <button type="button" aria-label="Space Habitat Studio" onClick={() => setViewportMode('2d')}
          className="inline-flex min-h-8 items-center gap-2 whitespace-nowrap rounded-md text-xs font-semibold focus-visible:outline-sky-600 cursor-pointer">
          <Compass className="h-5 w-5 text-sky-700" aria-hidden="true" />
          Space Habitat Studio
        </button>

        <div aria-label="Mission settings" role="group" className="order-last flex w-full flex-wrap items-center gap-x-2.5 gap-y-1 sm:order-none sm:w-auto">
          <MissionNumber
            label="Crew"
            ariaName="Crew size"
            suffix=""
            value={crewSize}
            min={2}
            max={12}
            buttonStep={1}
            onCommit={(nextCrew) => updateMission({ crewSize: nextCrew })}
          />
          <MissionNumber
            label="Duration"
            ariaName="Mission duration in days"
            suffix="days"
            value={durationDays}
            min={1}
            max={1000}
            buttonStep={10}
            onCommit={(nextDays) => updateMission({ durationDays: nextDays })}
          />
          <span
            aria-live="polite"
            title={`Net habitable volume: ${nhvPerCrewM3} m³ per crew (modeled target ≥ ${requiredNhvPerCrewM3} m³ for ${durationDays} days)`}
            className={`inline-flex min-h-7 items-center rounded-md border px-2 font-mono-telemetry text-[11px] font-semibold ${
              nhvAdequate
                ? 'border-emerald-200 bg-emerald-50/85 text-emerald-800'
                : 'border-rose-200 bg-rose-50/90 text-rose-800'
            }`}
          >
            {nhvPerCrewM3} m³/crew
          </span>
        </div>

        <nav aria-label="Studio tools" className="flex flex-wrap items-center gap-1">
          <button type="button" title="Undo (Ctrl+Z)" aria-label="Undo" className={buttonStyle} disabled={!canUndo} onClick={undo}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" title="Redo (Ctrl+Y)" aria-label="Redo" className={buttonStyle} disabled={!canRedo} onClick={redo}>
            <Redo2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" title="Save version" aria-label="Save version" className={buttonStyle}
            onClick={() => { saveSnapshot(); setSaved(true); }}>
            <Camera className="h-4 w-4" aria-hidden="true" />
            <span className="hidden xl:inline">{saved ? 'Saved' : 'Save version'}</span>
          </button>
          <span className="sr-only" role="status">{saved ? 'Version saved' : ''}</span>
          <button type="button" aria-label="Compare" aria-pressed={activeView === 'compare'} className={buttonStyle}
            onClick={() => {
              if (activeView === 'compare') setActiveView('studio');
              else setActiveView('compare');
            }}>
            <Columns2 className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Compare</span>
          </button>
          <button type="button" aria-label="Export" className={buttonStyle} onClick={() => setAuditModalOpen(true)}>
            <Download className="h-4 w-4" aria-hidden="true" />
            <span className="hidden xl:inline">Export</span>
          </button>
        </nav>

        <div aria-label="Workspace options" role="group" className="ml-auto flex items-center gap-1">
          {activeDrill !== 'none' && (
            <button type="button" className={`${buttonStyle} text-amber-900`} onClick={endDrill}>End drill</button>
          )}
          <ToolbarMenu label="View">{(close) => (
            <div aria-label="Canvas view">
              {([['2d', '2D CAD'], ['3d', '3D Walk'], ['split', 'Split view']] as const).map(([mode, label]) => (
                <button type="button" key={mode} className={menuItemStyle}
                  aria-pressed={activeView === 'studio' && viewportMode === mode}
                  onClick={() => { close(); setViewportMode(mode); }}>
                  {label}
                </button>
              ))}
            </div>
          )}</ToolbarMenu>
          <ToolbarMenu label="Advanced">{(close) => (
            <>
              <button type="button" className={menuItemStyle} onClick={() => { close(); setBudgetModalOpen(true); }}>Budget Builder</button>
              <button type="button" className={menuItemStyle} onClick={() => { close(); setMaterialsOpen(true); }}>Materials, launch &amp; BOM</button>
              <button type="button" className={menuItemStyle} onClick={() => { close(); setActiveView('weather'); }}>Solar weather</button>
              <button type="button" className={menuItemStyle} onClick={() => {
                close();
                if (activeView !== 'studio' || viewportMode === '3d') setViewportMode('2d');
                setCrewScheduleOpen(!crewScheduleOpen);
              }}>{crewScheduleOpen ? 'Hide crew schedule' : 'Crew schedule'}</button>
              <fieldset className="mt-1 border-t border-slate-200 pt-1">
                <legend className="px-2 text-xs font-semibold text-slate-600">Failure drills</legend>
                <button type="button" className={menuItemStyle} onClick={() => { close(); startDrill('hull_breach'); }}>Hull breach</button>
                <button type="button" className={menuItemStyle} onClick={() => { close(); startDrill('eclss_failure'); }}>ECLSS failure</button>
                <button type="button" className={menuItemStyle} onClick={() => { close(); startDrill('solar_particle_event'); }}>Solar particle event</button>
              </fieldset>
            </>
          )}</ToolbarMenu>
          <ToolbarMenu label="Help">{(close) => (
            <>
              <button type="button" className={menuItemStyle} onClick={() => {
                close();
                setViewportMode('2d');
                setJudgeTour(!judgeTourActive, 0);
              }}>{judgeTourActive ? 'End demo tour' : 'Demo Tour'}</button>
              <ul className="space-y-1 border-t border-slate-200 p-2 text-xs">
                <li>R to rotate</li>
                <li>Delete to remove a selected zone</li>
                <li>Ctrl / ⌘ Z to undo</li>
                <li>Ctrl / ⌘ Shift Z to redo</li>
                <li>Esc to close or clear selection</li>
              </ul>
              <details className="border-t border-slate-200 p-2 text-xs">
                <summary className="cursor-pointer font-semibold">Design references</summary>
                <ul className="space-y-2 pt-2 text-sky-800 underline">
                  <li><a href="https://www.nasa.gov/reference/7-0-habit-ability-functions-vol-2/" target="_blank" rel="noreferrer">NASA habitability functions</a></li>
                  <li><a href="https://ntrs.nasa.gov/citations/20140002738" target="_blank" rel="noreferrer">NASA habitat research</a></li>
                  <li><a href="https://ntrs.nasa.gov/citations/20200002973" target="_blank" rel="noreferrer">NASA technical reference</a></li>
                  <li><a href="https://www.isro.gov.in/Gaganyaan.html" target="_blank" rel="noreferrer">ISRO Gaganyaan</a></li>
                </ul>
              </details>
            </>
          )}</ToolbarMenu>
        </div>
      </div>
      {activeView === 'studio' && budgetCapM !== null && withinBudget !== null && (
        <div role="status" aria-label="Current layout budget"
          className={`mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t px-1 pt-1.5 text-xs ${withinBudget ? 'border-emerald-200 text-emerald-900' : 'border-rose-200 text-rose-900'}`}>
          <strong>{withinBudget ? 'Within budget' : 'Over budget'}</strong>
          <span>Estimated program cost <strong>${estimatedCostM.toFixed(2)}M</strong> of ${budgetCapM.toFixed(2)}M</span>
          <span>{budgetDifference} {withinBudget ? 'remaining' : 'over cap'}</span>
        </div>
      )}
      {materialsOpen && <MaterialsDialog onClose={() => setMaterialsOpen(false)} />}
    </header>
  );
};
