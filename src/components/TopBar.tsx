import React, { useState } from 'react';
import {
  Bot,
  Camera,
  Check,
  Coins,
  Columns2,
  Compass,
  Download,
  Flame,
  Footprints,
  Layers,
  PlayCircle,
  Redo2,
  RotateCcw,
  ShieldAlert,
  SplitSquareVertical,
  Undo2,
  XCircle,
} from 'lucide-react';
import { HABITAT_PRESETS } from '../data/presets';
import { DrillScenario } from '../types/habitat';
import { ViewportMode, useHabitatStore } from '../store/habitatStore';

export const TopBar: React.FC = () => {
  const {
    activePresetId,
    activeView,
    viewportMode,
    activeDrill,
    past,
    future,
    lastRuleFix,
    snapshots,
    stormStress,
    judgeTourActive,
    rightPanelTab,
    rightSidebarCollapsed,
    aiStatus,
    budgetModalOpen,
    loadPreset,
    setActiveView,
    setViewportMode,
    setJudgeTour,
    setAuditModalOpen,
    setBudgetModalOpen,
    undo,
    redo,
    undoRuleFix,
    saveSnapshot,
    startDrill,
    endDrill,
    setRightPanelTab,
    toggleRightSidebar,
    setMobileDrawer,
  } = useHabitatStore();

  const [savedToast, setSavedToast] = useState(false);

  const handleSaveSnapshot = () => {
    saveSnapshot();
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
  };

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
    <header className="min-h-12 shrink-0 frosted-bar border-b border-[var(--border-subtle)] px-2 lg:px-3 py-1 flex flex-wrap xl:flex-nowrap items-center justify-between gap-1.5 select-none z-20">
      {/* Left: App Title + Preset Dropdown + Reset + Undo/Redo */}
      <div className="flex items-center gap-1 min-w-0 shrink-0">
        <button
          type="button"
          onClick={() => setViewportMode('2d')}
          className="flex items-center gap-1.5 shrink-0 text-left cursor-pointer group"
          title="Return to 2D CAD Studio (Shortcuts: R rotate • Del remove • Ctrl+Z/Y undo/redo)"
        >
          <div className="w-7 h-7 rounded-lg bg-sky-600/10 border border-sky-600/25 flex items-center justify-center group-hover:bg-sky-600/15 transition-colors">
            <Compass className="w-4 h-4 text-sky-700" />
          </div>
          <div className="hidden md:block leading-tight">
            <div className="text-[12.5px] font-semibold tracking-tight text-[var(--text-primary)]">
              Space Habitat Studio
            </div>
            <div className="text-[9.5px] font-mono-telemetry text-sky-700 hidden 2xl:block">
              NASA-STD-3001 • HRP CAD
            </div>
          </div>
        </button>

        <div className="h-4 w-px bg-[var(--border-subtle)] hidden sm:block" />

        <div className="flex items-center gap-1 min-w-0">
          <select
            aria-label="Habitat Preset"
            value={activePresetId}
            onChange={(e) => loadPreset(e.target.value)}
            className="bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs font-medium rounded-md px-1.5 py-1 w-[118px] sm:w-[136px] 2xl:w-[205px] truncate outline-none focus:border-sky-600 cursor-pointer transition-colors shrink-0"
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

        <div className="flex items-center border border-[var(--border-subtle)] rounded-md bg-[var(--surface-elevated)] overflow-hidden shrink-0">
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
            aria-label="Back (Undo Fix)"
            title={`Undo Fix: ${lastRuleFix.actionTaken}`}
            className="hidden xl:inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span className="2xl:hidden">← Undo</span>
            <span className="hidden 2xl:inline">← Back (Undo Fix)</span>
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
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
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

      {/* Right: Simulate Drill, Snapshot, Compare, Solar Storm, Demo Tour, Export */}
      <div className="flex items-center gap-1 whitespace-nowrap shrink-0">
        {/* Interactive "What-If" Failure Simulator Dropdown + End Drill Pill */}
        {activeDrill !== 'none' ? (
          <button
            type="button"
            onClick={endDrill}
            className="flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-xs transition-colors cursor-pointer"
            title="Exit What-If Failure Drill and restore nominal operations"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>End Drill</span>
          </button>
        ) : (
          <div className="hidden sm:flex items-center relative">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-600 absolute left-2 pointer-events-none" />
            <select
              aria-label="Simulate Drill"
              value={activeDrill}
              onChange={(e) => startDrill(e.target.value as DrillScenario)}
              className="pl-6.5 pr-1.5 py-1 rounded-md text-xs font-medium bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] outline-none focus:border-sky-600 cursor-pointer transition-colors max-w-[108px] 2xl:max-w-[185px] truncate"
            >
              <option value="none">Simulate Drill…</option>
              <option value="hull_breach">1. Micrometeorite Hull Breach</option>
              <option value="eclss_failure">2. ECLSS Fan Failure (CO₂)</option>
              <option value="solar_particle_event">3. Solar Particle Event (SPE)</option>
            </select>
          </div>
        )}

        <button
          type="button"
          onClick={handleSaveSnapshot}
          title="Save Layout Snapshot for Compare Mode"
          aria-label="Save Snapshot"
          className="hidden md:flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          {savedToast ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-emerald-700 font-semibold hidden 2xl:inline">Saved</span>
            </>
          ) : (
            <>
              <Camera className="w-3.5 h-3.5 text-sky-700" />
              <span className="hidden 2xl:inline">Snapshot</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => setBudgetModalOpen(true)}
          title="Synthesize Complete Habitat (Shape, Materials, Shielding & ECLSS) for a Target Budget"
          className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            budgetModalOpen
              ? 'bg-emerald-600 text-white border-emerald-700'
              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
          }`}
        >
          <Coins className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Budget Build</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView(activeView === 'compare' ? 'studio' : 'compare')}
          className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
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
          aria-label={`Solar Storm ${stormStress.verdict}`}
          title="Live NOAA GOES Solar Storm Stress Test"
          className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            activeView === 'weather'
              ? 'bg-sky-50 text-sky-900 border-sky-300'
              : 'bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`}
        >
          <Flame className="w-3.5 h-3.5 text-amber-600" />
          <span className="hidden 2xl:inline">Solar Storm</span>
          <span
            className={`text-[10px] font-mono-telemetry font-semibold px-1.5 rounded-full border ${stormBadgeCls}`}
          >
            {stormStress.verdict}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setJudgeTour(!judgeTourActive, 0)}
          aria-label="Demo Tour"
          className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            judgeTourActive
              ? 'bg-sky-600 text-white border-sky-700'
              : 'bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`}
          title="Launch 4-Step Demo Tour"
        >
          <PlayCircle className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">Demo Tour</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveView('studio');
            const openingCopilot =
              rightPanelTab !== 'copilot' || rightSidebarCollapsed || activeView !== 'studio';
            setRightPanelTab(openingCopilot ? 'copilot' : 'audit');
            if (openingCopilot && rightSidebarCollapsed) {
              toggleRightSidebar();
            }
            if (typeof window !== 'undefined' && window.innerWidth < 1024) {
              setMobileDrawer('right');
            }
          }}
          aria-label="AI Copilot"
          className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            activeView === 'studio' && rightPanelTab === 'copilot' && !rightSidebarCollapsed
              ? 'bg-sky-600 text-white border-sky-700'
              : 'bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`}
          title="Open Adaption AI Habitat Copilot"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              aiStatus?.adaptionReachable
                ? 'bg-emerald-400'
                : aiStatus?.adaptionConfigured
                  ? 'bg-sky-400'
                  : 'bg-amber-400'
            }`}
          />
          <Bot className="w-3.5 h-3.5" />
          <span className="hidden lg:inline 2xl:hidden">Copilot</span>
          <span className="hidden 2xl:inline">AI Copilot</span>
        </button>

        <button
          type="button"
          onClick={() => setAuditModalOpen(true)}
          title="Export NASA-STD-3001 Verification Report (JSON / HTML / PDF)"
          className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Export</span>
        </button>
      </div>
    </header>
  );
};
