import React, { useMemo, useState } from 'react';
import {
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { HABITAT_PRESETS } from '../data/presets';
import { getZoneEffectiveCatalog, ZONE_TYPES_LIST } from '../data/zoneCatalog';
import { getRequiredNhvPerCrew } from '../engine/ruleEngine';
import { GravityRegime, HullType, ZoneCatalogEntry, ZoneType } from '../types/habitat';
import { formatDeckLabel, useHabitatStore } from '../store/habitatStore';

interface LeftSidebarProps {
  isMobileDrawer?: boolean;
}

const CONCISE_ZONE_NAMES: Record<Exclude<ZoneType, 'custom'>, string> = {
  crew_quarters: 'Crew Quarters',
  galley: 'Galley & Wardroom',
  hygiene: 'Hygiene (UWMS)',
  exercise: 'Exercise & ARED',
  eclss: 'ECLSS & Water',
  medical: 'Medical & Lab',
  airlock: 'Airlock Hatch',
  storm_shelter: 'Storm Shelter',
  stowage: 'Stowage & Water',
};

export const LeftSidebar: React.FC<LeftSidebarProps> = ({ isMobileDrawer = false }) => {
  const {
    activePresetId,
    activeDeck,
    mission,
    zones,
    report,
    selectedZoneId,
    leftSidebarCollapsed,
    customTemplates,
    toggleLeftSidebar,
    updateMission,
    updateHull,
    addZone,
    addCustomTemplateZone,
    setCustomModalOpen,
    clearAllZones,
    setMobileDrawer,
  } = useHabitatStore();

  const [tab, setTab] = useState<'zones' | 'mission'>('zones');
  const [hoveredEntry, setHoveredEntry] = useState<{
    entry: ZoneCatalogEntry;
    top: number;
    left: number;
  } | null>(null);

  const zoneCounts = useMemo(() => {
    const counts = new Map<ZoneType, number>();
    for (const z of zones) {
      counts.set(z.type, (counts.get(z.type) ?? 0) + 1);
    }
    return counts;
  }, [zones]);

  const activePreset = useMemo(
    () => HABITAT_PRESETS.find((p) => p.id === activePresetId),
    [activePresetId]
  );

  const selectedZone = useMemo(
    () => (selectedZoneId ? zones.find((z) => z.id === selectedZoneId) ?? null : null),
    [zones, selectedZoneId]
  );
  const selectedEntry = selectedZone ? getZoneEffectiveCatalog(selectedZone) : null;

  if (!isMobileDrawer && leftSidebarCollapsed) {
    return (
      <aside className="w-9 shrink-0 frosted-bar border-r border-[var(--border-subtle)] flex flex-col items-center py-2.5 gap-3 h-full select-none z-10">
        <button
          type="button"
          onClick={toggleLeftSidebar}
          title="Expand Zones & Mission Panel"
          aria-label="Expand Zones and Mission Panel"
          className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
        <span
          className="text-[11px] font-medium text-[var(--text-muted)] tracking-wide"
          style={{ writingMode: 'vertical-rl' }}
        >
          Zones &amp; Mission
        </span>
      </aside>
    );
  }

  const gravities: Array<{ id: GravityRegime; label: string }> = [
    { id: '0g', label: '0g' },
    { id: '1/6g', label: '1/6g' },
    { id: '3/8g', label: '3/8g' },
  ];

  const hullTypes: Array<{ id: HullType; label: string }> = [
    { id: 'rigid_cylinder', label: 'Rigid Cylinder' },
    { id: 'inflatable', label: 'Inflatable TransHab' },
    { id: 'surface_dome', label: 'Surface Dome' },
  ];

  const handleDragStart = (e: React.DragEvent, type: ZoneType) => {
    setHoveredEntry(null);
    e.dataTransfer.setData('application/x-habitat-zone', type);
    e.dataTransfer.effectAllowed = 'copy';
  };

  return (
    <aside
      className={`${
        isMobileDrawer ? 'w-72 max-w-[86vw] bg-white' : 'w-[220px] frosted-bar'
      } shrink-0 border-r border-[var(--border-subtle)] flex flex-col h-full overflow-hidden select-none z-10`}
    >
      {/* Slim Header: Zones | Mission Tabs + Collapse */}
      <div className="p-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5">
        <div className="grid grid-cols-2 gap-0.5 flex-1 bg-[var(--surface-elevated)] p-0.5 rounded-lg border border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setTab('zones')}
            className={`py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
              tab === 'zones'
                ? 'bg-white text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Zones
          </button>
          <button
            type="button"
            onClick={() => setTab('mission')}
            className={`py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
              tab === 'mission'
                ? 'bg-white text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Mission
          </button>
        </div>

        {isMobileDrawer ? (
          <button
            type="button"
            aria-label="Close Sidebar"
            onClick={() => setMobileDrawer('none')}
            className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Collapse Sidebar"
            title="Collapse Panel"
            onClick={toggleLeftSidebar}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Pinned Gross Vol | Dry+Wet | Launch $M Hairline Strip (Parity with backup-v1 across both tabs) */}
      <div className="grid grid-cols-3 divide-x divide-[var(--border-subtle)] border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/50 text-center py-1.5">
        <div>
          <div className="text-[9.5px] text-[var(--text-muted)]">Gross Vol</div>
          <div className="text-[11px] font-mono-telemetry font-semibold text-[var(--text-primary)]">
            {report.grossVolumeM3}m³
          </div>
        </div>
        <div>
          <div className="text-[9.5px] text-[var(--text-muted)]">Dry+Wet</div>
          <div className="text-[11px] font-mono-telemetry font-semibold text-[var(--text-primary)]">
            {(report.estimatedMassKg / 1000).toFixed(1)}t
          </div>
        </div>
        <div>
          <div className="text-[9.5px] text-[var(--text-muted)]">Launch</div>
          <div className="text-[11px] font-mono-telemetry font-semibold text-emerald-700">
            ${report.estimatedLaunchCostM}M
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto flex flex-col">
        {tab === 'zones' ? (
          <div className="flex-1 flex flex-col justify-between">
            <div>
              <div className="px-3 py-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span className="truncate">
                  {mission.hull.decks > 1
                    ? `${formatDeckLabel(activeDeck, mission.hull.decks, true)} • ${zones.filter((z) => z.deck === activeDeck).length}/${zones.length}`
                    : `${zones.length} placed`}
                </span>
                {zones.length > 0 && (
                  <button
                    type="button"
                    onClick={clearAllZones}
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-rose-600 transition-colors cursor-pointer shrink-0"
                    title="Clear all modules"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                )}
              </div>

              {/* Clean Single-Line Habitat Zone Rows */}
              <div className="px-1.5 space-y-0.5">
                {ZONE_TYPES_LIST.map((entry) => {
                  const count = zoneCounts.get(entry.type) ?? 0;
                  return (
                    <div
                      key={entry.type}
                      draggable
                      onDragStart={(e) => handleDragStart(e, entry.type)}
                      onMouseEnter={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setHoveredEntry({
                          entry,
                          top: Math.min(window.innerHeight - 150, Math.max(56, rect.top - 4)),
                          left: rect.right + 10,
                        });
                      }}
                      onMouseLeave={() => setHoveredEntry(null)}
                      className="group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--surface-elevated)] transition-colors cursor-grab active:cursor-grabbing"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
                          style={{ backgroundColor: entry.color }}
                        />
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {CONCISE_ZONE_NAMES[entry.type as Exclude<ZoneType, 'custom'>]}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {count > 0 && (
                          <span className="text-[10px] font-mono-telemetry text-[var(--text-muted)]">
                            {count}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => addZone(entry.type)}
                          title={`Add ${entry.label}`}
                          aria-label={`Add ${entry.label}`}
                          className="w-6 h-6 rounded-md bg-white hover:bg-sky-50 text-[var(--text-secondary)] hover:text-sky-700 border border-[var(--border-subtle)] hover:border-sky-300 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* User-Defined Custom Modules */}
                {customTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    draggable
                    onDragStart={(e) => {
                      setHoveredEntry(null);
                      e.dataTransfer.setData('application/x-habitat-custom-tpl', tpl.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    title={`${tpl.width}×${tpl.height}m • ${tpl.illuminanceLux} lx • ${tpl.noiseEmitDba} dBA${tpl.isWaterMassShield ? ' • H₂O Shield' : ''}`}
                    className="group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-sky-50/45 hover:bg-sky-50 transition-colors cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
                        style={{ backgroundColor: tpl.color }}
                      />
                      <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                        {tpl.label}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => addCustomTemplateZone(tpl.id)}
                      title={`Add ${tpl.label}`}
                      aria-label={`Add ${tpl.label}`}
                      className="w-6 h-6 rounded-md bg-white hover:bg-sky-50 text-[var(--text-secondary)] hover:text-sky-700 border border-[var(--border-subtle)] hover:border-sky-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* "+ Custom Module" Builder Trigger */}
              <div className="px-2.5 pt-2.5 pb-1">
                <button
                  type="button"
                  onClick={() => setCustomModalOpen(true)}
                  className="w-full py-1.5 px-2.5 rounded-lg border border-dashed border-sky-400 bg-sky-50/55 hover:bg-sky-100/70 text-sky-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>+ Custom Module</span>
                </button>
              </div>
            </div>

            {/* Clean Selected-Zone Details Card (Shown only when a zone is selected) */}
            {selectedZone && selectedEntry && (
              <div className="m-2.5 p-2.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] space-y-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: selectedEntry.color }}
                  />
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {selectedZone.label}
                  </span>
                </div>
                <div className="text-[11px] font-mono-telemetry text-[var(--text-secondary)]">
                  {mission.hull.decks > 1 ? `Deck ${selectedZone.deck + 1} • ` : ''}
                  {selectedZone.width.toFixed(2)}×{selectedZone.height.toFixed(2)}m •{' '}
                  {selectedEntry.illuminanceLux} lx • {selectedEntry.noiseEmitDba} dBA
                </div>
                <div className="text-[11px] text-[var(--text-muted)] leading-snug">
                  {selectedEntry.isWaterMassShield
                    ? 'TransHab H₂O / parasitic SPE shield'
                    : selectedEntry.isContaminationSource
                      ? 'Requires ≥3.0m bio-separation'
                      : selectedEntry.description}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {activePreset && (
              <div className="px-3 py-2.5 bg-[var(--surface-elevated)]/65 space-y-1">
                <div className="text-[11px] font-semibold text-sky-800">
                  {activePreset.heritageRef}
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-snug text-pretty">
                  {activePreset.tagline}
                </p>
              </div>
            )}

            {/* Mission Parameters */}
            <div className="p-3 space-y-3">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Mission Profile
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[var(--text-secondary)]">Crew Size</span>
                  <span className="font-mono-telemetry font-semibold text-[var(--text-primary)]">
                    {mission.crewSize} crew
                  </span>
                </div>
                <input
                  aria-label="Crew Size"
                  type="range"
                  min={2}
                  max={12}
                  step={1}
                  value={mission.crewSize}
                  onChange={(e) => updateMission({ crewSize: Number(e.target.value) })}
                  className="cad-slider"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[var(--text-secondary)]">
                    Duration (≥{getRequiredNhvPerCrew(mission.durationDays)} m³)
                  </span>
                  <span className="font-mono-telemetry font-semibold text-[var(--text-primary)]">
                    {mission.durationDays}d
                  </span>
                </div>
                <input
                  aria-label="Mission Duration"
                  type="range"
                  min={30}
                  max={1000}
                  step={10}
                  value={mission.durationDays}
                  onChange={(e) => updateMission({ durationDays: Number(e.target.value) })}
                  className="cad-slider"
                />
              </div>

              <div>
                <div className="text-xs text-[var(--text-secondary)] mb-1.5">Gravity Regime</div>
                <div className="grid grid-cols-3 gap-1">
                  {gravities.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => updateMission({ gravity: g.id })}
                      className={`py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                        mission.gravity === g.id
                          ? 'bg-sky-50 text-sky-900 border-sky-400 font-semibold'
                          : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Pressure Hull Geometry */}
            <div className="p-3 space-y-3">
              <div className="text-xs font-semibold text-[var(--text-primary)]">Pressure Hull</div>

              <div className="space-y-1">
                {hullTypes.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => updateHull({ type: h.id })}
                    className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                      mission.hull.type === h.id
                        ? 'bg-sky-50 text-sky-900 border-sky-400 font-semibold'
                        : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {h.label}
                  </button>
                ))}
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[var(--text-secondary)]">Diameter</span>
                  <span className="font-mono-telemetry font-semibold text-[var(--text-primary)]">
                    {mission.hull.diameter.toFixed(1)} m
                  </span>
                </div>
                <input
                  aria-label="Hull Diameter"
                  type="range"
                  min={4.2}
                  max={10.0}
                  step={0.2}
                  value={mission.hull.diameter}
                  onChange={(e) => updateHull({ diameter: Number(e.target.value) })}
                  className="cad-slider"
                />
              </div>

              {mission.hull.type !== 'surface_dome' && (
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-[var(--text-secondary)]">Length</span>
                    <span className="font-mono-telemetry font-semibold text-[var(--text-primary)]">
                      {mission.hull.length.toFixed(1)} m
                    </span>
                  </div>
                  <input
                    aria-label="Hull Length"
                    type="range"
                    min={8.0}
                    max={20.0}
                    step={0.5}
                    value={mission.hull.length}
                    onChange={(e) => updateHull({ length: Number(e.target.value) })}
                    className="cad-slider"
                  />
                </div>
              )}

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[var(--text-secondary)]">Decks</span>
                  <span className="font-mono-telemetry font-semibold text-[var(--text-primary)]">
                    {mission.hull.decks}D
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {[1, 2, 3].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => updateHull({ decks: d })}
                      className={`py-1 rounded-md text-xs font-mono-telemetry border transition-colors cursor-pointer ${
                        mission.hull.decks === d
                          ? 'bg-sky-50 text-sky-900 border-sky-400 font-semibold'
                          : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {d}D
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Compact Mass & Cost Readout */}
            <div className="p-3 bg-[var(--surface-elevated)]/50 grid grid-cols-3 gap-1.5 text-center">
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">Gross</div>
                <div className="text-[11px] font-mono-telemetry font-semibold text-[var(--text-primary)]">
                  {report.grossVolumeM3}m³
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">Mass</div>
                <div className="text-[11px] font-mono-telemetry font-semibold text-[var(--text-primary)]">
                  {(report.estimatedMassKg / 1000).toFixed(1)}t
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">Launch</div>
                <div className="text-[11px] font-mono-telemetry font-semibold text-emerald-700">
                  ${report.estimatedLaunchCostM}M
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Floating Frosted Hover Tooltip for Zone Specs (Never clutters list rows) */}
      {hoveredEntry && !isMobileDrawer && (
        <div
          role="tooltip"
          style={{ top: hoveredEntry.top, left: hoveredEntry.left }}
          className="fixed z-50 w-56 frosted-pill rounded-xl p-3 pointer-events-none space-y-1.5"
        >
          <div className="flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: hoveredEntry.entry.color }}
            />
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {hoveredEntry.entry.label}
            </span>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
            {hoveredEntry.entry.description}
          </p>
          <div className="pt-1 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-mono-telemetry text-[var(--text-muted)]">
            <span>
              {hoveredEntry.entry.defaultWidth}×{hoveredEntry.entry.defaultHeight}m
            </span>
            <span>• {hoveredEntry.entry.illuminanceLux} lx</span>
            <span>• {hoveredEntry.entry.noiseEmitDba} dBA</span>
            {hoveredEntry.entry.isWaterMassShield && (
              <span className="text-sky-700 font-semibold">• H₂O Shield</span>
            )}
            {hoveredEntry.entry.isContaminationSource && (
              <span className="text-amber-700 font-semibold">• Bio-Sep ≥3m</span>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
