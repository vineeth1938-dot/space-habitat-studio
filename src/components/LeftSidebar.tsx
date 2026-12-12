import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Coins,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Plus,
  Shapes,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { HABITAT_PRESETS } from '../data/presets';
import {
  getCompatibleHullMaterials,
  getCompatibleShieldingMaterials,
  INTERIOR_MATERIALS,
  LAUNCH_PROVIDERS,
} from '../data/materialCatalog';
import { getZoneEffectiveCatalog, ZONE_TYPES_LIST } from '../data/zoneCatalog';
import { getHullBounds, getResolvedFootprint } from '../engine/hullMath';
import { GEOMETRY_LIMITS } from '../engine/polygonGeometry';
import { getRequiredNhvPerCrew } from '../engine/ruleEngine';
import { formatDeckLabel, useHabitatStore } from '../store/habitatStore';
import {
  FootprintPresetId,
  GravityRegime,
  HullGeometry,
  HullMaterialId,
  HullType,
  InteriorMaterialId,
  LaunchProviderId,
  Point2D,
  ShieldingMaterialId,
  ZoneCatalogEntry,
  ZoneType,
} from '../types/habitat';
import { MissionResourcesPanel } from './MissionResourcesPanel';

interface LeftSidebarProps {
  isMobileDrawer?: boolean;
}

type LeftTab = 'zones' | 'mission' | 'geometry' | 'resources';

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

const FOOTPRINT_PRESET_OPTIONS: Array<{ id: FootprintPresetId; label: string }> = [
  { id: 'legacy_hull', label: 'Legacy Envelope' },
  { id: 'rectangle', label: 'Rectangle' },
  { id: 'rounded_rectangle', label: 'Rounded Rect' },
  { id: 'circle', label: 'Circle' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'regular_polygon', label: 'Regular Polygon' },
  { id: 'l_shape', label: 'L-Shape' },
  { id: 't_shape', label: 'T-Shape' },
  { id: 'custom_polygon', label: 'Custom Outline' },
];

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
    hullValidationError,
    toggleLeftSidebar,
    updateMission,
    requestHullChange,
    clearHullValidationError,
    openOutlineEditor,
    addZone,
    addCustomTemplateZone,
    setCustomModalOpen,
    setBudgetModalOpen,
    updateMaterials,
    clearAllZones,
    setMobileDrawer,
    exportWorkspaceJson,
    importWorkspaceJson,
  } = useHabitatStore();

  const [tab, setTab] = useState<LeftTab>('zones');
  const [showCoordTable, setShowCoordTable] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const resolvedFootprint = useMemo(() => getResolvedFootprint(mission.hull), [mission.hull]);
  const bounds = useMemo(() => getHullBounds(mission.hull), [mission.hull]);

  if (!isMobileDrawer && leftSidebarCollapsed) {
    return (
      <aside className="w-9 shrink-0 frosted-bar border-r border-[var(--border-subtle)] flex flex-col items-center py-2.5 gap-3 h-full select-none z-10">
        <button
          type="button"
          onClick={toggleLeftSidebar}
          title="Expand Zones, Geometry & Resources Panel"
          aria-label="Expand Zones, Geometry and Resources Panel"
          className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
        <span
          className="text-[11px] font-medium text-[var(--text-muted)] tracking-wide"
          style={{ writingMode: 'vertical-rl' }}
        >
          Zones • Geometry • Resources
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

  const activeFootprintPreset: FootprintPresetId = mission.hull.footprintPreset ?? 'legacy_hull';
  const isSymmetricRadius =
    activeFootprintPreset === 'circle' ||
    activeFootprintPreset === 'regular_polygon' ||
    (activeFootprintPreset === 'legacy_hull' && mission.hull.type === 'surface_dome');

  const applyHullPatch = (patch: Partial<HullGeometry>) => {
    requestHullChange(patch);
  };

  const handleVertexCoordEdit = (idx: number, axis: 'x' | 'y', rawVal: string) => {
    const num = Number(rawVal);
    if (!Number.isFinite(num)) return;
    const baseRing = resolvedFootprint.outer.map((p) => ({ ...p }));
    if (idx < 0 || idx >= baseRing.length) return;
    baseRing[idx] = {
      ...baseRing[idx],
      [axis]: Number(num.toFixed(2)),
    };
    requestHullChange({
      footprintPreset: 'custom_polygon',
      customOutline: baseRing,
    });
  };

  const handleAddVertexInTable = () => {
    const ring = resolvedFootprint.outer;
    if (ring.length < 3 || ring.length >= GEOMETRY_LIMITS.maxOuterVertices) return;
    const last = ring[ring.length - 1];
    const first = ring[0];
    const mid: Point2D = {
      x: Number(((last.x + first.x) / 2).toFixed(2)),
      y: Number(((last.y + first.y) / 2).toFixed(2)),
    };
    requestHullChange({
      footprintPreset: 'custom_polygon',
      customOutline: [...ring, mid],
    });
  };

  const handleDeleteVertexInTable = (idx: number) => {
    const ring = resolvedFootprint.outer;
    if (ring.length <= 3) return;
    const next = ring.filter((_, i) => i !== idx);
    requestHullChange({
      footprintPreset: 'custom_polygon',
      customOutline: next,
    });
  };

  const handleDragStart = (e: React.DragEvent, type: ZoneType) => {
    setHoveredEntry(null);
    e.dataTransfer.setData('application/x-habitat-zone', type);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleExportJson = () => {
    const json = exportWorkspaceJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${mission.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-workspace.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = importWorkspaceJson(text);
      setImportStatus(res.ok ? 'Workspace JSON imported.' : res.error ?? 'Import failed.');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <aside
      className={`${
        isMobileDrawer ? 'w-80 max-w-[90vw] bg-white' : 'w-[254px] frosted-bar'
      } shrink-0 border-r border-[var(--border-subtle)] flex flex-col h-full overflow-hidden select-none z-10`}
    >
      {/* Header: 4 Tabs (Zones | Mission | Geometry | Resources) + Collapse */}
      <div className="p-1.5 border-b border-[var(--border-subtle)] flex items-center gap-1">
        <div
          role="tablist"
          aria-label="Design Workspace Sections"
          className="grid grid-cols-4 gap-0.5 flex-1 bg-[var(--surface-elevated)] p-0.5 rounded-lg border border-[var(--border-subtle)]"
        >
          {(
            [
              { id: 'zones', label: 'Zones' },
              { id: 'mission', label: 'Mission' },
              { id: 'geometry', label: 'Geom' },
              { id: 'resources', label: 'Res' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              title={
                item.id === 'geometry'
                  ? 'Habitat Geometry & Custom Shapes'
                  : item.id === 'resources'
                    ? 'Mission Resources & Endurance'
                    : item.label
              }
              className={`py-1 px-1 rounded-md text-[11px] font-medium transition-all cursor-pointer truncate ${
                tab === item.id
                  ? 'bg-white text-[var(--text-primary)] shadow-xs font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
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

      {/* Pinned Gross Vol | Dry+Wet | Launch $M Hairline Strip */}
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
        {tab === 'zones' && (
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
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Custom Module</span>
                </button>
              </div>
            </div>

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
        )}

        {tab === 'mission' && (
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
                <div className="flex items-center justify-between text-xs mb-1 gap-2">
                  <label htmlFor="mission-crew-num" className="text-[var(--text-secondary)]">
                    Crew Size
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id="mission-crew-num"
                      type="number"
                      min={2}
                      max={12}
                      step={1}
                      value={mission.crewSize}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          updateMission({ crewSize: Math.max(2, Math.min(12, Math.round(v))) });
                        }
                      }}
                      className="w-12 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                    />
                    <span className="text-[10px] text-[var(--text-muted)]">crew</span>
                  </div>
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
                <div className="flex items-center justify-between text-xs mb-1 gap-2">
                  <label htmlFor="mission-duration-num" className="text-[var(--text-secondary)]">
                    Duration (≥{getRequiredNhvPerCrew(mission.durationDays)} m³/CM)
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id="mission-duration-num"
                      type="number"
                      min={1}
                      max={1000}
                      step={1}
                      value={mission.durationDays}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          updateMission({ durationDays: Math.max(1, Math.min(1000, Math.round(v))) });
                        }
                      }}
                      className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                    />
                    <span className="text-[10px] text-[var(--text-muted)]">d</span>
                  </div>
                </div>
                <input
                  aria-label="Mission Duration"
                  type="range"
                  min={1}
                  max={1000}
                  step={1}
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

            {/* Quick Cross-Tab Navigation + Workspace JSON */}
            <div className="p-3 space-y-2">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setTab('geometry')}
                  className="py-1.5 px-2 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
                >
                  Edit Geometry →
                </button>
                <button
                  type="button"
                  onClick={() => setTab('resources')}
                  className="py-1.5 px-2 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
                >
                  Resources →
                </button>
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="flex-1 py-1.5 px-2 rounded border border-[var(--border-subtle)] bg-white hover:bg-[var(--surface-hover)] text-[10.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Download className="w-3 h-3" /> Export JSON
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 py-1.5 px-2 rounded border border-[var(--border-subtle)] bg-white hover:bg-[var(--surface-hover)] text-[10.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3 h-3" /> Import JSON
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportJsonFile}
                  className="hidden"
                />
              </div>
              {importStatus && (
                <div className="text-[10px] text-sky-800 bg-sky-50 border border-sky-200 rounded px-2 py-1">
                  {importStatus}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'geometry' && (
          <div className="divide-y divide-[var(--border-subtle)] text-xs">
            {/* Validation Error Banner */}
            {hullValidationError && (
              <div
                role="alert"
                className="m-2.5 p-2 rounded-lg bg-rose-50 border border-rose-300 text-rose-800 text-[11px] space-y-1"
              >
                <div className="flex items-center justify-between gap-1 font-semibold">
                  <span className="inline-flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    Invalid Geometry
                  </span>
                  <button
                    type="button"
                    aria-label="Dismiss geometry error"
                    onClick={clearHullValidationError}
                    className="p-0.5 hover:text-rose-950 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <p className="leading-snug">{hullValidationError}</p>
              </div>
            )}

            {/* Footprint Shape Presets */}
            <div className="p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Shapes className="w-3.5 h-3.5 text-sky-700" />
                  Outer Footprint Shape
                </span>
                <span className="font-mono-telemetry text-[10px] text-[var(--text-muted)]">
                  {resolvedFootprint.grossFootprintAreaM2.toFixed(1)} m²
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1">
                {FOOTPRINT_PRESET_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyHullPatch({ footprintPreset: opt.id })}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium border text-left truncate transition-colors cursor-pointer ${
                      activeFootprintPreset === opt.id
                        ? 'bg-sky-50 text-sky-900 border-sky-400 font-semibold'
                        : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {activeFootprintPreset === 'legacy_hull' && (
                <div className="pt-1 space-y-1">
                  <div className="text-[10.5px] text-[var(--text-muted)]">Pressure Shell Profile</div>
                  <div className="grid grid-cols-3 gap-1">
                    {hullTypes.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => applyHullPatch({ type: h.id })}
                        className={`px-1.5 py-1 rounded text-[10px] font-medium border truncate cursor-pointer ${
                          mission.hull.type === h.id
                            ? 'bg-sky-50 text-sky-900 border-sky-400 font-semibold'
                            : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)]'
                        }`}
                      >
                        {h.id === 'rigid_cylinder'
                          ? 'Cylinder'
                          : h.id === 'inflatable'
                            ? 'Inflatable'
                            : 'Dome'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Editable Numeric + Slider Measurements (metres) */}
            <div className="p-2.5 space-y-2.5">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Dimensions (metres)
              </div>

              {!isSymmetricRadius && activeFootprintPreset !== 'custom_polygon' && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <label htmlFor="geom-length-m" className="text-[var(--text-secondary)]">
                      Width / X-Span
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        id="geom-length-m"
                        type="number"
                        min={GEOMETRY_LIMITS.minSpanM}
                        max={GEOMETRY_LIMITS.maxSpanM}
                        step={0.25}
                        value={Number(mission.hull.length.toFixed(2))}
                        onChange={(e) => applyHullPatch({ length: Number(e.target.value) })}
                        className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                      />
                      <span className="text-[10px] text-[var(--text-muted)]">m</span>
                    </div>
                  </div>
                  <input
                    aria-label="Width X-Span Slider"
                    type="range"
                    min={GEOMETRY_LIMITS.minSpanM}
                    max={28}
                    step={0.5}
                    value={Math.min(28, mission.hull.length)}
                    onChange={(e) => applyHullPatch({ length: Number(e.target.value) })}
                    className="cad-slider"
                  />
                </div>
              )}

              {activeFootprintPreset !== 'custom_polygon' && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <label htmlFor="geom-diameter-m" className="text-[var(--text-secondary)]">
                      {isSymmetricRadius ? 'Diameter' : 'Depth / Y-Span'}
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        id="geom-diameter-m"
                        type="number"
                        min={GEOMETRY_LIMITS.minSpanM}
                        max={GEOMETRY_LIMITS.maxSpanM}
                        step={0.25}
                        value={Number(mission.hull.diameter.toFixed(2))}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          applyHullPatch(isSymmetricRadius ? { diameter: v, length: v } : { diameter: v });
                        }}
                        className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                      />
                      <span className="text-[10px] text-[var(--text-muted)]">m</span>
                    </div>
                  </div>
                  <input
                    aria-label="Diameter or Depth Slider"
                    type="range"
                    min={GEOMETRY_LIMITS.minSpanM}
                    max={28}
                    step={0.5}
                    value={Math.min(28, mission.hull.diameter)}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      applyHullPatch(isSymmetricRadius ? { diameter: v, length: v } : { diameter: v });
                    }}
                    className="cad-slider"
                  />
                </div>
              )}

              {/* Shape-specific parameters */}
              {activeFootprintPreset === 'rounded_rectangle' && (
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="geom-corner-r" className="text-[var(--text-secondary)]">
                    Corner Radius
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id="geom-corner-r"
                      type="number"
                      min={0.2}
                      max={10}
                      step={0.2}
                      value={mission.hull.shapeConfig?.cornerRadiusM ?? 1.2}
                      onChange={(e) =>
                        applyHullPatch({
                          shapeConfig: {
                            ...mission.hull.shapeConfig,
                            cornerRadiusM: Number(e.target.value),
                          },
                        })
                      }
                      className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                    />
                    <span className="text-[10px] text-[var(--text-muted)]">m</span>
                  </div>
                </div>
              )}

              {activeFootprintPreset === 'regular_polygon' && (
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="geom-poly-sides" className="text-[var(--text-secondary)]">
                    Polygon Sides
                  </label>
                  <input
                    id="geom-poly-sides"
                    type="number"
                    min={3}
                    max={16}
                    step={1}
                    value={mission.hull.shapeConfig?.polygonSides ?? 6}
                    onChange={(e) =>
                      applyHullPatch({
                        shapeConfig: {
                          ...mission.hull.shapeConfig,
                          polygonSides: Math.round(Number(e.target.value)),
                        },
                      })
                    }
                    className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                  />
                </div>
              )}

              {(activeFootprintPreset === 'l_shape' || activeFootprintPreset === 't_shape') && (
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="geom-wing-ratio" className="text-[var(--text-secondary)]">
                    Wing Ratio
                  </label>
                  <input
                    id="geom-wing-ratio"
                    type="number"
                    min={0.25}
                    max={0.75}
                    step={0.05}
                    value={mission.hull.shapeConfig?.wingRatio ?? 0.45}
                    onChange={(e) =>
                      applyHullPatch({
                        shapeConfig: {
                          ...mission.hull.shapeConfig,
                          wingRatio: Number(e.target.value),
                        },
                      })
                    }
                    className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                  />
                </div>
              )}

              {/* Wall Thickness */}
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="geom-wall-m" className="text-[var(--text-secondary)]">
                  Wall Thickness
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id="geom-wall-m"
                    type="number"
                    min={GEOMETRY_LIMITS.minWallThicknessM}
                    max={GEOMETRY_LIMITS.maxWallThicknessM}
                    step={0.05}
                    value={Number(mission.hull.wallThickness.toFixed(2))}
                    onChange={(e) => applyHullPatch({ wallThickness: Number(e.target.value) })}
                    className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                  />
                  <span className="text-[10px] text-[var(--text-muted)]">m</span>
                </div>
              </div>

              {/* Deck Height & Habitat Height */}
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="geom-deck-h" className="text-[var(--text-secondary)]">
                  Deck Height
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id="geom-deck-h"
                    type="number"
                    min={GEOMETRY_LIMITS.minDeckHeightM}
                    max={GEOMETRY_LIMITS.maxDeckHeightM}
                    step={0.1}
                    value={Number(bounds.deckHeight.toFixed(2))}
                    onChange={(e) => applyHullPatch({ deckHeight: Number(e.target.value) })}
                    className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                  />
                  <span className="text-[10px] text-[var(--text-muted)]">m</span>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="geom-total-h" className="text-[var(--text-secondary)]">
                  Habitat Height
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id="geom-total-h"
                    type="number"
                    min={GEOMETRY_LIMITS.minDeckHeightM * mission.hull.decks}
                    max={GEOMETRY_LIMITS.maxDeckHeightM * mission.hull.decks}
                    step={0.1}
                    value={Number(bounds.totalHeight.toFixed(2))}
                    onChange={(e) => applyHullPatch({ totalHeight: Number(e.target.value) })}
                    className="w-14 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right font-mono-telemetry text-[11px]"
                  />
                  <span className="text-[10px] text-[var(--text-muted)]">m</span>
                </div>
              </div>

              {/* Decks 1..5 */}
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[var(--text-secondary)]">Decks</span>
                  <span className="font-mono-telemetry font-semibold">{mission.hull.decks}D</span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {[1, 2, 3, 4, 5].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => applyHullPatch({ decks: d })}
                      className={`py-1 rounded text-[11px] font-mono-telemetry border cursor-pointer ${
                        mission.hull.decks === d
                          ? 'bg-sky-50 text-sky-900 border-sky-400 font-semibold'
                          : 'bg-white text-[var(--text-secondary)] border-[var(--border-subtle)]'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Interactive Custom Outline & Exclusion Holes */}
            <div className="p-2.5 space-y-2">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Custom Outline &amp; Exclusions
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => openOutlineEditor('draw_outer')}
                  className="py-1.5 px-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <PenTool className="w-3 h-3" />
                  Draw Outline
                </button>
                <button
                  type="button"
                  onClick={() => openOutlineEditor('edit_vertices')}
                  className="py-1.5 px-2 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
                >
                  Edit Vertices
                </button>
              </div>
              <button
                type="button"
                onClick={() => openOutlineEditor('draw_hole')}
                className="w-full py-1.5 px-2 rounded-lg border border-dashed border-amber-400 bg-amber-50/50 hover:bg-amber-50 text-amber-900 text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                Add Exclusion Hole (Ring / Shaft)
              </button>

              {(mission.hull.holes?.length ?? 0) > 0 && (
                <div className="space-y-1">
                  <div className="text-[10.5px] font-medium text-[var(--text-secondary)]">
                    Active Holes ({mission.hull.holes?.length ?? 0})
                  </div>
                  {(mission.hull.holes ?? []).map((_, hIdx) => (
                    <div
                      key={hIdx}
                      className="flex items-center justify-between px-2 py-1 rounded border border-[var(--border-subtle)] bg-white text-[10.5px]"
                    >
                      <span className="font-mono-telemetry">Hole #{hIdx + 1}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const nextHoles = (mission.hull.holes ?? []).filter((__, i) => i !== hIdx);
                          requestHullChange({ holes: nextHoles });
                        }}
                        className="text-rose-600 hover:text-rose-800 cursor-pointer"
                        title="Remove hole"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Coordinate-Based Vertex Table */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowCoordTable((v) => !v)}
                  className="w-full py-1 text-left text-[11px] font-medium text-sky-700 hover:underline cursor-pointer"
                >
                  {showCoordTable ? '▾ Hide' : '▸ Show'} Vertex Coordinates ({resolvedFootprint.outer.length})
                </button>
                {showCoordTable && (
                  <div className="mt-1.5 space-y-1 max-h-44 overflow-y-auto pr-0.5">
                    {resolvedFootprint.outer.map((pt, idx) => (
                      <div key={idx} className="flex items-center gap-1 text-[10px] font-mono-telemetry">
                        <span className="w-5 text-[var(--text-muted)]">V{idx + 1}</span>
                        <input
                          aria-label={`Vertex ${idx + 1} X`}
                          type="number"
                          step={0.25}
                          value={Number(pt.x.toFixed(2))}
                          onChange={(e) => handleVertexCoordEdit(idx, 'x', e.target.value)}
                          className="w-16 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right"
                        />
                        <input
                          aria-label={`Vertex ${idx + 1} Y`}
                          type="number"
                          step={0.25}
                          value={Number(pt.y.toFixed(2))}
                          onChange={(e) => handleVertexCoordEdit(idx, 'y', e.target.value)}
                          className="w-16 px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-white text-right"
                        />
                        <button
                          type="button"
                          disabled={resolvedFootprint.outer.length <= 3}
                          onClick={() => handleDeleteVertexInTable(idx)}
                          title="Delete vertex"
                          className="p-0.5 text-[var(--text-muted)] hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={handleAddVertexInTable}
                      className="w-full py-1 rounded border border-[var(--border-subtle)] bg-white hover:bg-[var(--surface-hover)] text-[10.5px] font-medium cursor-pointer"
                    >
                      + Append Vertex
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Materials & Parametric Program Cost */}
            <div className="p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1">
                  <Coins className="w-3.5 h-3.5 text-emerald-700" />
                  Materials &amp; Launch
                </span>
                <span className="font-mono-telemetry text-[10.5px] font-bold text-emerald-800">
                  ${report.costBreakdown.totalProgramCostM}M
                </span>
              </div>

              <div className="space-y-1.5 text-[10.5px]">
                <div>
                  <label htmlFor="mat-hull-select" className="block text-[10px] text-[var(--text-muted)]">
                    Hull Material
                  </label>
                  <select
                    id="mat-hull-select"
                    value={mission.materials?.hullMaterial ?? 'al_li_2195'}
                    onChange={(e) =>
                      updateMaterials({ hullMaterial: e.target.value as HullMaterialId })
                    }
                    className="w-full px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white"
                  >
                    {getCompatibleHullMaterials(mission.gravity).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.shortName} ({m.radiationBaseGcm2} g/cm²)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mat-int-select" className="block text-[10px] text-[var(--text-muted)]">
                    Interior &amp; Acoustic Panels
                  </label>
                  <select
                    id="mat-int-select"
                    value={mission.materials?.interiorMaterial ?? 'nomex_honeycomb'}
                    onChange={(e) =>
                      updateMaterials({ interiorMaterial: e.target.value as InteriorMaterialId })
                    }
                    className="w-full px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white"
                  >
                    {Object.values(INTERIOR_MATERIALS).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.shortName} (+{m.acousticBonusDb} dB)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mat-shield-select" className="block text-[10px] text-[var(--text-muted)]">
                    Radiation Shielding
                  </label>
                  <select
                    id="mat-shield-select"
                    value={mission.materials?.shieldingMaterial ?? 'hdpe_polyethylene'}
                    onChange={(e) =>
                      updateMaterials({ shieldingMaterial: e.target.value as ShieldingMaterialId })
                    }
                    className="w-full px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white"
                  >
                    {getCompatibleShieldingMaterials(mission.gravity).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.shortName} (+{m.extraGcm2} g/cm²)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mat-launch-select" className="block text-[10px] text-[var(--text-muted)]">
                    Launch Provider
                  </label>
                  <select
                    id="mat-launch-select"
                    value={mission.materials?.launchProvider ?? 'heritage_expendable'}
                    onChange={(e) =>
                      updateMaterials({ launchProvider: e.target.value as LaunchProviderId })
                    }
                    className="w-full px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-white"
                  >
                    {Object.values(LAUNCH_PROVIDERS).map((lp) => (
                      <option key={lp.id} value={lp.id}>
                        {lp.shortName} ($
                        {lp.costPerKgByGravity[mission.gravity].toLocaleString()}/kg)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setBudgetModalOpen(true)}
                className="w-full py-1.5 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Coins className="w-3 h-3" />
                Open Budget Builder
              </button>
            </div>

            {/* Area, Volume & Documented Geometry Limits */}
            <div className="p-2.5 bg-[var(--surface-elevated)]/55 space-y-1.5 text-[10.5px]">
              <div className="grid grid-cols-2 gap-1 font-mono-telemetry">
                <div>Gross Area: {resolvedFootprint.grossFootprintAreaM2.toFixed(1)} m²</div>
                <div>Usable Area: {resolvedFootprint.usableFootprintAreaM2.toFixed(1)} m²</div>
                <div>NHV Total: {report.nhvM3.toFixed(1)} m³</div>
                <div>Span: {bounds.width.toFixed(1)}×{bounds.depth.toFixed(1)}m</div>
              </div>
              <div className="text-[9.5px] text-[var(--text-muted)] leading-snug">
                Limits: {GEOMETRY_LIMITS.minSpanM}–{GEOMETRY_LIMITS.maxSpanM} m span, ≤
                {GEOMETRY_LIMITS.maxAreaM2} m² footprint, ≤{GEOMETRY_LIMITS.maxOuterVertices} outer
                vertices, ≤{GEOMETRY_LIMITS.maxHoles} holes. Custom planar outlines are conceptual
                layouts, not pressure-vessel certification.
              </div>
            </div>
          </div>
        )}

        {tab === 'resources' && <MissionResourcesPanel />}
      </div>

      {/* Floating Frosted Hover Tooltip for Zone Specs */}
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
