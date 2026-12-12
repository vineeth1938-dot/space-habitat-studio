import React, { useEffect, useRef, useState } from 'react';
import { Camera, Columns2, Compass, Download, Redo2, Undo2 } from 'lucide-react';
import { useHabitatStore } from '../store/habitatStore';
import { MaterialsDialog } from './MaterialsDialog';

const buttonStyle = 'inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-white px-2 text-xs font-medium hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-sky-600 disabled:opacity-40';
const menuItemStyle = 'block w-full rounded-md px-2 py-2 text-left text-xs font-medium hover:bg-sky-50 focus-visible:outline-sky-600';

function MissionNumber({ label, suffix, value, min, max, onCommit }: {
  label: string;
  suffix: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-[var(--text-secondary)]">
      <span>{label}</span>
      <input
        aria-label={suffix ? 'Mission duration in days' : 'Crew size'}
        type="number"
        min={min}
        max={max}
        value={draft ?? value}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={() => {
          if (draft?.trim() && Number.isFinite(Number(draft))) {
            const next = Math.max(min, Math.min(max, Math.round(Number(draft))));
            if (next !== value) onCommit(next);
          }
          setDraft(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            event.stopPropagation();
            setDraft(null);
          }
        }}
        className="min-h-8 w-[4.25rem] rounded-md border border-[var(--border-subtle)] bg-white px-1.5 text-right font-mono-telemetry text-xs font-semibold text-[var(--text-primary)] focus-visible:outline-sky-600"
      />
      {suffix}
    </label>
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
      <summary ref={trigger} className={`${buttonStyle} cursor-pointer list-none`}>{label}</summary>
      <div className="absolute right-2 top-full z-30 sm:right-0 mt-1 max-h-[65dvh] w-52 max-w-[90vw] overflow-y-auto rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg">
        {children(close)}
      </div>
    </details>
  );
}

export const TopBar: React.FC = () => {
  const store = useHabitatStore();
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 1800);
    return () => window.clearTimeout(timer);
  }, [saved]);

  return (
    <header className="relative z-30 shrink-0 border-b border-[var(--border-subtle)] px-2 py-1.5 frosted-bar lg:px-3">
      <div className="mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <button type="button" aria-label="Space Habitat Studio" onClick={() => store.setViewportMode('2d')}
          className="inline-flex min-h-8 items-center gap-2 whitespace-nowrap rounded-md text-xs font-semibold focus-visible:outline-sky-600">
          <Compass className="h-5 w-5 text-sky-700" aria-hidden="true" />
          Space Habitat Studio
        </button>

        <div aria-label="Mission settings" role="group" className="order-last flex w-full flex-wrap items-center gap-x-3 gap-y-1 sm:order-none sm:w-auto">
          <MissionNumber label="Crew" suffix="" value={store.mission.crewSize} min={2} max={12}
            onCommit={(crewSize) => store.updateMission({ crewSize })} />
          <MissionNumber label="Duration" suffix="days" value={store.mission.durationDays} min={1} max={1000}
            onCommit={(durationDays) => store.updateMission({ durationDays })} />
        </div>

        <nav aria-label="Studio tools" className="flex flex-wrap items-center gap-1">
          <button type="button" title="Undo (Ctrl+Z)" aria-label="Undo" className={buttonStyle} disabled={!store.past.length} onClick={store.undo}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" title="Redo (Ctrl+Y)" aria-label="Redo" className={buttonStyle} disabled={!store.future.length} onClick={store.redo}>
            <Redo2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" title="Save version" aria-label="Save version" className={buttonStyle}
            onClick={() => { store.saveSnapshot(); setSaved(true); }}>
            <Camera className="h-4 w-4" aria-hidden="true" />
            <span className="hidden xl:inline">{saved ? 'Saved' : 'Save version'}</span>
          </button>
          <span className="sr-only" role="status">{saved ? 'Version saved' : ''}</span>
          <button type="button" aria-label="Compare" aria-pressed={store.activeView === 'compare'} className={buttonStyle}
            onClick={() => {
              if (store.activeView === 'compare') store.setActiveView('studio');
              else store.setActiveView('compare');
            }}>
            <Columns2 className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Compare</span>
          </button>
          <button type="button" aria-label="Export" className={buttonStyle} onClick={() => store.setAuditModalOpen(true)}>
            <Download className="h-4 w-4" aria-hidden="true" />
            <span className="hidden xl:inline">Export</span>
          </button>
        </nav>

        <div aria-label="Workspace options" role="group" className="ml-auto flex items-center gap-1">
          {store.activeDrill !== 'none' && (
            <button type="button" className={`${buttonStyle} text-amber-900`} onClick={store.endDrill}>End drill</button>
          )}
          <ToolbarMenu label="View">{(close) => (
            <div aria-label="Canvas view">
              {([['2d', '2D CAD'], ['3d', '3D Walk'], ['split', 'Split view']] as const).map(([mode, label]) => (
                <button type="button" key={mode} className={menuItemStyle}
                  aria-pressed={store.activeView === 'studio' && store.viewportMode === mode}
                  onClick={() => { close(); store.setViewportMode(mode); }}>
                  {label}
                </button>
              ))}
            </div>
          )}</ToolbarMenu>
          <ToolbarMenu label="Advanced">{(close) => (
            <>
              <button type="button" className={menuItemStyle} onClick={() => { close(); store.setBudgetModalOpen(true); }}>Budget Builder</button>
              <button type="button" className={menuItemStyle} onClick={() => { close(); setMaterialsOpen(true); }}>Materials, launch &amp; BOM</button>
              <button type="button" className={menuItemStyle} onClick={() => { close(); store.setActiveView('weather'); }}>Solar weather</button>
              <button type="button" className={menuItemStyle} onClick={() => {
                close();
                if (store.activeView !== 'studio' || store.viewportMode === '3d') store.setViewportMode('2d');
                store.setCrewScheduleOpen(!store.crewScheduleOpen);
              }}>{store.crewScheduleOpen ? 'Hide crew schedule' : 'Crew schedule'}</button>
              <fieldset className="mt-1 border-t border-slate-200 pt-1">
                <legend className="px-2 text-xs font-semibold text-slate-600">Failure drills</legend>
                <button type="button" className={menuItemStyle} onClick={() => { close(); store.startDrill('hull_breach'); }}>Hull breach</button>
                <button type="button" className={menuItemStyle} onClick={() => { close(); store.startDrill('eclss_failure'); }}>ECLSS failure</button>
                <button type="button" className={menuItemStyle} onClick={() => { close(); store.startDrill('solar_particle_event'); }}>Solar particle event</button>
              </fieldset>
            </>
          )}</ToolbarMenu>
          <ToolbarMenu label="Help">{(close) => (
            <>
              <button type="button" className={menuItemStyle} onClick={() => {
                close();
                store.setViewportMode('2d');
                store.setJudgeTour(!store.judgeTourActive, 0);
              }}>{store.judgeTourActive ? 'End demo tour' : 'Demo Tour'}</button>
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
      {materialsOpen && <MaterialsDialog onClose={() => setMaterialsOpen(false)} />}
    </header>
  );
};
