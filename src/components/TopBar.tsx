import React from 'react';
import {
  Columns2,
  Compass,
  Download,
  Flame,
  Footprints,
  Layers,
  PlayCircle,
  Redo2,
  RotateCcw,
  SplitSquareVertical,
  Undo2,
} from 'lucide-react';
import { HABITAT_PRESETS } from '../data/presets';
import { ViewportMode, useHabitatStore } from '../store/habitatStore';

export const TopBar: React.FC = () => {
  const {
    activePresetId,
    activeView,
    viewportMode,
    past,
    future,
    lastRuleFix,
    snapshots,
    stormStress,
    judgeTourActive,
    loadPreset,
    setActiveView,
    setViewportMode,
    setJudgeTour,
    setAuditModalOpen,
    undo,
    redo,
    undoRuleFix,
  } = useHabitatStore();

  const viewportOptions: Array<{
    id: ViewportMode;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
  }> = [
    {
      id: '2d',
      label: '2D CAD',
      shortLabel: '2D',
      icon: <Layers className="w-3.5 h-3.5" />,
    },
    {
      id: '3d',
      label: '3D Walk',
      shortLabel: '3D',
      icon: <Footprints className="w-3.5 h-3.5" />,
    },
    {
      id: 'split',
      label: 'Split',
      shortLabel: 'Split',
      icon: <SplitSquareVertical className="w-3.5 h-3.5" />,
    },
  ];

  const stormBadgeCls =
    stormStress.verdict === 'FAIL'
      ? 'bg-rose-100 text-rose-800 border-rose-200'
      : stormStress.verdict === 'MARGINAL'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : 'bg-emerald-100 text-emerald-800 border-emerald-200';

  return (
    <header className="h-12 shrink-0 frosted-bar border-b border-[var(--border-subtle)] px-3 flex items-center justify-between gap-2 select-none z-20">
      {/* Left: App Title + Preset Dropdown + Undo/Redo */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => setViewportMode('2d')}
          className="flex items-center gap-2 shrink-0 text-left cursor-pointer group"
        >
          <div className="w-7 h-7 rounded-lg bg-sky-600/10 border border-sky-600/25 flex items-center justify-center group-hover:bg-sky-600/15 transition-colors">
            <Compass className="w-4 h-4 text-sky-700" />
          </div>
          <span className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)] hidden sm:inline">
            Space Habitat Studio
          </span>
        </button>

        <div className="h-4 w-px bg-[var(--border-subtle)] hidden sm:block" />

        <div className="hidden sm:flex items-center gap-1 min-w-0">
          <select
            aria-label="Habitat Preset"
            value={activePresetId}
            onChange={(e) => loadPreset(e.target.value)}
            className="bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs font-medium rounded-md px-2 py-1 max-w-[140px] sm:max-w-[185px] xl:max-w-[235px] truncate outline-none focus:border-sky-600 cursor-pointer transition-colors"
          >
            {HABITAT_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => loadPreset(activePresetId)}
            title="Reset preset to baseline layout"
            aria-label="Reset Preset"
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="hidden md:flex items-center border border-[var(--border-subtle)] rounded-md bg-[var(--surface-elevated)] overflow-hidden shrink-0">
          <button
            type="button"
            onClick={undo}
            disabled={past.length === 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-3.5 bg-[var(--border-subtle)]" />
          <button
            type="button"
            onClick={redo}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {lastRuleFix && (
          <button
            type="button"
            onClick={undoRuleFix}
            title={`Undo Fix: ${lastRuleFix.actionTaken}`}
            className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 transition-colors cursor-pointer shrink-0"
          >
            <span>← Back (Undo Fix)</span>
          </button>
        )}
      </div>

      {/* Center: Segmented "2D CAD | 3D Walk | Split" Switch */}
      <nav
        aria-label="Viewport Mode"
        className="flex items-center bg-[var(--surface-elevated)] p-0.5 rounded-lg border border-[var(--border-subtle)] gap-0.5 shrink-0"
      >
        {viewportOptions.map((opt) => {
          const isActive = activeView === 'studio' && viewportMode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setViewportMode(opt.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                isActive
                  ? 'bg-white text-[var(--text-primary)] shadow-xs border border-[var(--border-subtle)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              {opt.icon}
              <span className="hidden md:inline">{opt.label}</span>
              <span className="md:hidden">{opt.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Compact Compare, Solar Storm, Demo Tour, and Export Buttons */}
      <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
        <button
          type="button"
          onClick={() => setActiveView(activeView === 'compare' ? 'studio' : 'compare')}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            activeView === 'compare'
              ? 'bg-sky-50 text-sky-900 border-sky-300'
              : 'bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`}
        >
          <Columns2 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Compare</span>
          <span className="text-[10px] font-mono-telemetry px-1.5 rounded-full bg-white border border-[var(--border-subtle)] text-[var(--text-secondary)]">
            {snapshots.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView(activeView === 'weather' ? 'studio' : 'weather')}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            activeView === 'weather'
              ? 'bg-sky-50 text-sky-900 border-sky-300'
              : 'bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`}
        >
          <Flame className="w-3.5 h-3.5 text-amber-600" />
          <span className="hidden lg:inline">Solar Storm</span>
          <span
            className={`text-[10px] font-mono-telemetry font-semibold px-1.5 rounded-full border ${stormBadgeCls}`}
          >
            {stormStress.verdict}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setJudgeTour(!judgeTourActive, 0)}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            judgeTourActive
              ? 'bg-sky-600 text-white border-sky-700'
              : 'bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`}
          title="Launch 4-Step Demo Tour"
        >
          <PlayCircle className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Demo Tour</span>
        </button>

        <button
          type="button"
          onClick={() => setAuditModalOpen(true)}
          title="Export NASA-STD-3001 Verification Report (JSON / HTML / PDF)"
          className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--text-primary)] hover:bg-slate-800 text-white transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Export</span>
        </button>
      </div>
    </header>
  );
};
