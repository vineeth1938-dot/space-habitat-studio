import React, { useEffect } from 'react';
import { AlertTriangle, Clock, Pause, Play, Users, X } from 'lucide-react';
import {
  CrewScheduleFrame,
  SCHEDULE_MILESTONES,
} from '../engine/crewSchedule';
import { useHabitatStore } from '../store/habitatStore';

interface CrewScheduleBarProps {
  frame: CrewScheduleFrame;
}

export const CrewScheduleBar: React.FC<CrewScheduleBarProps> = ({ frame }) => {
  const {
    crewScheduleOpen,
    crewScheduleHour,
    crewSchedulePlaying,
    setCrewScheduleOpen,
    setCrewScheduleHour,
    setCrewSchedulePlaying,
    highlightZones,
  } = useHabitatStore();

  useEffect(() => {
    if (!crewScheduleOpen || !crewSchedulePlaying) return;
    const timer = window.setInterval(() => {
      const cur = useHabitatStore.getState().crewScheduleHour;
      useHabitatStore.getState().setCrewScheduleHour((cur + 0.12) % 24);
    }, 80);
    return () => window.clearInterval(timer);
  }, [crewScheduleOpen, crewSchedulePlaying]);

  if (!crewScheduleOpen) return null;

  return (
    <div
      role="region"
      aria-label="24-Hour Crew Day-in-the-Life Schedule"
      className="absolute bottom-13 left-2.5 sm:left-1/2 sm:-translate-x-1/2 z-20 w-[min(560px,94vw)] frosted-pill rounded-2xl p-3 space-y-2 text-xs shadow-lg"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setCrewSchedulePlaying(!crewSchedulePlaying)}
            className="px-2.5 py-1 rounded-full bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
          >
            {crewSchedulePlaying ? (
              <>
                <Pause className="w-3 h-3" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" />
                <span>Play 24h</span>
              </>
            )}
          </button>

          <span className="font-mono-telemetry font-bold text-slate-900 text-sm shrink-0">
            {frame.formattedTime} UTC
          </span>
          <span className="text-[11px] font-medium text-[var(--text-secondary)] truncate">
            • {frame.phaseLabel}
          </span>
        </div>

        <button
          type="button"
          aria-label="Close Crew Schedule"
          onClick={() => setCrewScheduleOpen(false)}
          className="p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Scrubber Slider + Quick Milestone Jump Chips */}
      <div className="space-y-1.5">
        <input
          aria-label="24-Hour Crew Timeline Scrubber"
          type="range"
          min={0}
          max={23.95}
          step={0.05}
          value={crewScheduleHour}
          onChange={(e) => {
            setCrewSchedulePlaying(false);
            setCrewScheduleHour(Number(e.target.value));
          }}
          className="cad-slider"
        />

        <div className="flex items-center justify-between gap-1 overflow-x-auto pb-0.5">
          {SCHEDULE_MILESTONES.map((ms) => {
            const active = Math.abs(crewScheduleHour - ms.hour) < 0.75;
            return (
              <button
                key={ms.label}
                type="button"
                onClick={() => {
                  setCrewSchedulePlaying(false);
                  setCrewScheduleHour(ms.hour);
                }}
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono-telemetry whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-600/15 text-sky-900 font-semibold'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-white/70'
                }`}
              >
                {ms.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Crew Roster Mini-Telemetry */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-0.5">
        {frame.avatars.map((av) => (
          <div
            key={av.id}
            className="px-2 py-1 rounded-lg bg-white/80 border border-[var(--border-subtle)] flex items-center gap-1.5 min-w-0"
          >
            <span
              className="w-4 h-4 rounded-full text-[9px] font-mono-telemetry font-bold text-white flex items-center justify-center shrink-0"
              style={{ backgroundColor: av.color }}
            >
              {av.callsign}
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-semibold text-[var(--text-primary)] truncate">
                {av.activity}
              </div>
              <div className="text-[9.5px] font-mono-telemetry text-[var(--text-muted)]">
                Deck {av.deck + 1}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Live Schedule-Based Noise / Queue Conflict Alert */}
      {frame.conflicts.length > 0 ? (
        <div className="rounded-xl bg-rose-50/95 border border-rose-200 px-2.5 py-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-rose-900 truncate">
                {frame.conflicts[0].title}
              </div>
              <div className="text-[10px] text-rose-800 truncate">
                {frame.conflicts[0].detail}
              </div>
            </div>
          </div>
          {frame.conflicts[0].zoneIds.length > 0 && (
            <button
              type="button"
              onClick={() => highlightZones(frame.conflicts[0].zoneIds)}
              className="px-2 py-0.5 rounded-md bg-white border border-rose-200 text-[10px] font-semibold text-rose-800 hover:bg-rose-100 shrink-0 cursor-pointer"
            >
              Inspect
            </button>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-[10.5px] text-emerald-800 font-medium px-1">
          <Users className="w-3 h-3 text-emerald-600" />
          <span>Zero schedule-based sleep noise or hygiene queue conflicts at {frame.formattedTime}.</span>
        </div>
      )}
    </div>
  );
};

export const CrewScheduleToggleButton: React.FC<{ hasConflict: boolean }> = ({ hasConflict }) => {
  const { crewScheduleOpen, setCrewScheduleOpen } = useHabitatStore();
  return (
    <button
      type="button"
      aria-pressed={crewScheduleOpen}
      onClick={() => setCrewScheduleOpen(!crewScheduleOpen)}
      className={`flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
        crewScheduleOpen
          ? 'bg-indigo-600/14 text-indigo-900 font-semibold'
          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
      }`}
      title="Open 24-Hour Crew Day-in-the-Life Timeline Scrubber"
    >
      <Clock className="w-3 h-3" />
      <span>Crew Schedule</span>
      {hasConflict && <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />}
    </button>
  );
};
