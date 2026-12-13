import { create } from 'zustand';
import {
  AppliedRuleFixSummary,
  CustomZoneTemplate,
  DrillScenario,
  EgressPoint,
  EvaluationReport,
  HabitatMaterialsConfig,
  HullChangePreview,
  HullGeometry,
  LayoutSnapshot,
  LightingMode,
  MissionConfig,
  MissionResourcesConfig,
  OptimizationSummary,
  Point2D,
  ResupplyEvent,
  SpaceWeatherTelemetry,
  StormPresetId,
  StormStressResult,
  ZoneNode,
  ZoneType,
} from '../types/habitat';
import {
  AiProposalCandidate,
  AiServiceStatus,
  ValidatedAiAction,
} from '../types/ai';
import { fetchAiStatus } from '../services/aiClient';
import { HABITAT_PRESETS } from '../data/presets';
import { DEFAULT_MATERIALS_CONFIG } from '../data/materialCatalog';
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';
import { evaluateHabitat } from '../engine/ruleEngine';
import { autoOptimizeLayout } from '../engine/autoOptimize';
import { applyTargetedRuleFix } from '../engine/targetedFix';
import { egressEndpointFromReport } from '../engine/egressSummary';
import {
  computePointToPointAStar,
  SealedHazardRect,
  snapPointToWalkableFloor,
} from '../engine/egressAStar';
import {
  findInteriorAnchor,
  normalizeCustomPolygons,
  ringBounds,
} from '../engine/polygonGeometry';
import {
  applyHullResolution,
  clampZoneToHull,
  getHullBounds,
  getRectOverlapArea,
  getResolvedFootprint,
  isRectInsideHull,
  previewHullChange,
  sanitizeMissionConfig,
  sanitizeZoneNode,
  snapToGrid,
  validateHullEditInput,
} from '../engine/hullMath';
import {
  createOpenLoopBaselineResources,
  createRegenerativeStudyResources,
} from '../engine/resourcesEngine';
import {
  evaluateStormShelterStress,
  fetchNoaaSpaceWeather,
  getStormPreset,
} from '../services/noaaSpaceWeather';

export type ActiveView = 'studio' | 'compare' | 'weather';
export type JudgeTourStep = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type ViewportMode = '2d' | '3d' | 'split';
export type MobileDrawer = 'none' | 'left' | 'right';
export const LIVE_SNAPSHOT_ID = '__live__';

const SNAPSHOT_STORAGE_KEY = 'shs_carbon4_snapshots_v1';
export const WORKSPACE_STORAGE_KEY = 'shs_frosted_live_workspace_v1';

interface HistoryEntry {
  mission: MissionConfig;
  zones: ZoneNode[];
}

export interface ActiveWalkRoute {
  isCustom: boolean;
  pointA: EgressPoint;
  pointB: EgressPoint;
  reachable: boolean;
  points: EgressPoint[];
  distanceM: number;
}

export function formatDeckLabel(deckIdx: number, totalDecks: number, concise = false): string {
  const num = deckIdx + 1;
  if (totalDecks <= 1) return concise ? 'D1' : 'Deck 1';
  if (totalDecks === 2) {
    const tag = deckIdx === 0 ? 'Lower' : 'Upper';
    return concise ? `D${num} (${tag})` : `Deck ${num} (${tag})`;
  }
  if (totalDecks === 3) {
    const tag = deckIdx === 0 ? 'Lower' : deckIdx === 1 ? 'Mid' : 'Upper';
    return concise ? `D${num} (${tag})` : `Deck ${num} (${tag})`;
  }
  return concise ? `D${num}` : `Deck ${num}`;
}

export function resolveActiveWalkRoute(
  mission: MissionConfig,
  zones: ZoneNode[],
  report: EvaluationReport,
  activeDeck: number,
  walkPointA: EgressPoint | null,
  walkPointB: EgressPoint | null,
  sealedRects: SealedHazardRect[] = []
): ActiveWalkRoute {
  const { width, depth, wall } = getHullBounds(mission.hull);
  const deckZones = zones.filter((z) => z.deck === activeDeck);
  const deckHazards = sealedRects.filter((h) => h.deck === activeDeck);

  // Default A -> B derived from longest reachable A* egress path on active deck (or corridor spine)
  const deckReachable = report.egress.airlockPaths
    .filter((p) => p.deck === activeDeck && p.reachable && p.points.length >= 2)
    .sort((a, b) => b.distanceM - a.distanceM);

  const resolved = getResolvedFootprint(mission.hull);
  const safeAnchor = findInteriorAnchor(resolved.usableOuter, resolved.usableHoles, {
    x: wall + 0.9,
    y: depth / 2,
  });
  const safeEndAnchor = findInteriorAnchor(resolved.usableOuter, resolved.usableHoles, {
    x: width - wall - 1.2,
    y: depth / 2,
  });

  const fallbackA: EgressPoint =
    deckReachable[0]?.points[0] ??
    snapPointToWalkableFloor(mission.hull, deckZones, safeAnchor.x, safeAnchor.y, deckHazards) ?? {
      x: Number(safeAnchor.x.toFixed(2)),
      y: Number(safeAnchor.y.toFixed(2)),
    };

  const fallbackB: EgressPoint =
    deckReachable[0]?.points[deckReachable[0].points.length - 1] ??
    snapPointToWalkableFloor(
      mission.hull,
      deckZones,
      safeEndAnchor.x,
      safeEndAnchor.y,
      deckHazards
    ) ?? {
      x: Number(safeEndAnchor.x.toFixed(2)),
      y: Number(safeEndAnchor.y.toFixed(2)),
    };

  if (!walkPointA && !walkPointB) {
    if (deckReachable[0]) {
      return {
        isCustom: false,
        pointA: fallbackA,
        pointB: fallbackB,
        reachable: true,
        points: deckReachable[0].points,
        distanceM: deckReachable[0].distanceM,
      };
    }
    const spine = computePointToPointAStar(
      mission.hull,
      deckZones,
      fallbackA,
      fallbackB,
      deckHazards
    );
    return {
      isCustom: false,
      pointA: fallbackA,
      pointB: fallbackB,
      reachable: spine.reachable,
      points: spine.points,
      distanceM: spine.distanceM,
    };
  }

  const effA = walkPointA ?? fallbackA;
  const effB = walkPointB ?? fallbackB;
  const custom = computePointToPointAStar(mission.hull, deckZones, effA, effB, deckHazards);
  return {
    isCustom: true,
    pointA: effA,
    pointB: effB,
    reachable: custom.reachable,
    points: custom.points,
    distanceM: custom.distanceM,
  };
}

export type OutlineEditorMode = 'draw_outer' | 'edit_vertices' | 'draw_hole' | 'edit_holes';

export interface OutlineEditorSnapshot {
  outer: Point2D[];
  holes: Point2D[][];
}

export interface OutlineEditorState {
  active: boolean;
  mode: OutlineEditorMode;
  outer: Point2D[];
  holes: Point2D[][];
  activeHoleIndex: number | null;
  draftPoints: Point2D[];
  gridSnapM: number;
  past: OutlineEditorSnapshot[];
  future: OutlineEditorSnapshot[];
}

export interface HabitatState {
  activePresetId: string;
  mission: MissionConfig;
  zones: ZoneNode[];
  report: EvaluationReport;

  pendingHullPreview: HullChangePreview | null;
  hullValidationError: string | null;
  outlineEditor: OutlineEditorState;

  activeDeck: number;
  activeView: ActiveView;
  viewportMode: ViewportMode;
  leftSidebarCollapsed: boolean;
  rightSidebarCollapsed: boolean;
  mobileDrawer: MobileDrawer;
  selectedZoneId: string | null;
  highlightedZoneIds: string[];
  focusPulseTick: number;

  walkPointA: EgressPoint | null;
  walkPointB: EgressPoint | null;
  walkRouteTick: number;

  showEgressOverlay: boolean;
  showHazardOverlay: boolean;
  showAirflowOverlay: boolean;
  showOrientationCues: boolean;
  lightingMode: LightingMode;

  judgeTourActive: boolean;
  judgeTourStep: JudgeTourStep;
  auditModalOpen: boolean;

  // Interactive "What-If" Failure Simulator
  activeDrill: DrillScenario;
  breachedZoneId: string | null;
  breachRect: SealedHazardRect | null;

  // 24-Hour Crew Day-in-the-Life Schedule
  crewScheduleOpen: boolean;
  crewScheduleHour: number;
  crewSchedulePlaying: boolean;

  // Custom Zone Builder
  customTemplates: CustomZoneTemplate[];
  customModalOpen: boolean;

  // Budget & Materials Full-Habitat Synthesizer
  budgetModalOpen: boolean;

  past: HistoryEntry[];
  future: HistoryEntry[];
  lastOptimization: OptimizationSummary | null;
  lastRuleFix: AppliedRuleFixSummary | null;

  rightPanelTab: 'audit' | 'copilot';
  aiStatus: AiServiceStatus | null;
  aiProposal: AiProposalCandidate | null;

  snapshots: LayoutSnapshot[];
  compareIds: [string, string];

  weather: SpaceWeatherTelemetry;
  weatherLoading: boolean;
  stormStress: StormStressResult;

  // Actions
  loadPreset: (presetId: string) => void;
  updateMission: (partial: Partial<Omit<MissionConfig, 'hull'>>) => void;
  updateHull: (partial: Partial<HullGeometry>) => void;
  requestHullChange: (partialOrHull: Partial<HullGeometry>) => { ok: boolean; errors: string[] };
  confirmHullChange: (strategy: 'relocate_unlocked' | 'keep_flagged') => void;
  cancelHullPreview: () => void;
  clearHullValidationError: () => void;
  openOutlineEditor: (mode?: OutlineEditorMode) => void;
  closeOutlineEditor: () => void;
  setOutlineEditorMode: (mode: OutlineEditorMode) => void;
  setOutlineActiveHoleIndex: (idx: number | null) => void;
  setOutlineGridSnap: (snapM: number) => void;
  addOutlineDraftVertex: (pt: Point2D) => void;
  undoOutlineDraftPoint: () => void;
  finishOutlineDraftPolygon: () => void;
  moveOutlineVertex: (kind: 'outer' | 'hole', holeIdx: number, vertexIdx: number, pt: Point2D) => void;
  insertOutlineVertex: (kind: 'outer' | 'hole', holeIdx: number, afterIdx: number, pt: Point2D) => void;
  deleteOutlineVertex: (kind: 'outer' | 'hole', holeIdx: number, vertexIdx: number) => void;
  deleteOutlineHole: (holeIdx: number) => void;
  setOutlineRingCoords: (kind: 'outer' | 'hole', holeIdx: number, points: Point2D[]) => void;
  undoOutlineEdit: () => void;
  redoOutlineEdit: () => void;
  applyOutlineEditor: () => { ok: boolean; errors: string[] };
  initResourcesPreset: (preset: 'open_loop_table1' | 'regenerative_study') => void;
  updateResources: (partial: Partial<MissionResourcesConfig>) => void;
  clearResourcesConfig: () => void;
  addResupplyEvent: (ev: Omit<ResupplyEvent, 'id'>) => void;
  removeResupplyEvent: (id: string) => void;
  setBudgetModalOpen: (open: boolean) => void;
  updateMaterials: (partial: Partial<HabitatMaterialsConfig>) => void;
  clearMaterialsConfig: () => void;
  applyBudgetDesign: (mission: MissionConfig, zones: ZoneNode[], snapshotLabel?: string) => { ok: true } | { ok: false; error: string };
  exportWorkspaceJson: () => string;
  importWorkspaceJson: (jsonText: string) => { ok: boolean; error?: string };
  addZone: (type: ZoneType, x?: number, y?: number) => void;
  updateZone: (id: string, partial: Partial<ZoneNode>, recordHistory?: boolean) => void;
  moveZone: (id: string, x: number, y: number, recordHistory?: boolean) => void;
  resizeZone: (
    id: string,
    width: number,
    height: number,
    x?: number,
    y?: number,
    recordHistory?: boolean
  ) => void;
  commitZoneFrame: (id: string, x: number, y: number, width: number, height: number) => void;
  moveZoneToDeck: (id: string, targetDeck: number) => void;
  rotateZone: (id: string) => void;
  toggleZoneLock: (id: string) => void;
  duplicateZone: (id: string) => void;
  deleteZone: (id: string) => void;
  clearAllZones: () => void;
  selectZone: (id: string | null) => void;
  highlightZones: (ids: string[], switchDeck?: boolean) => void;
  setWalkPointA: (x: number, y: number) => void;
  setWalkPointB: (x: number, y: number) => void;
  resetWalkPoints: () => void;
  setActiveDeck: (deck: number) => void;
  setActiveView: (view: ActiveView) => void;
  setViewportMode: (mode: ViewportMode) => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setMobileDrawer: (drawer: MobileDrawer) => void;
  toggleEgressOverlay: () => void;
  toggleHazardOverlay: () => void;
  toggleAirflowOverlay: () => void;
  toggleOrientationCues: () => void;
  setLightingMode: (mode: LightingMode) => void;
  setJudgeTour: (active: boolean, step?: JudgeTourStep) => void;
  runJudgeTourStep: (step: JudgeTourStep) => void;
  setAuditModalOpen: (open: boolean) => void;
  undo: () => void;
  redo: () => void;
  runAutoOptimize: () => void;
  expandHullAndOptimize: () => void;
  revertOptimization: () => void;
  dismissOptimization: () => void;
  applyRuleFix: (violationId: string) => void;
  undoRuleFix: () => void;
  dismissRuleFix: () => void;
  startDrill: (scenario: DrillScenario) => void;
  endDrill: () => void;
  setCrewScheduleOpen: (open: boolean) => void;
  setCrewScheduleHour: (hour: number) => void;
  setCrewSchedulePlaying: (playing: boolean) => void;
  setCustomModalOpen: (open: boolean) => void;
  createCustomModule: (
    input: Omit<CustomZoneTemplate, 'id'>,
    placeNow?: boolean
  ) => CustomZoneTemplate;
  addCustomTemplateZone: (templateId: string, x?: number, y?: number) => void;
  saveSnapshot: (customName?: string) => LayoutSnapshot;
  deleteSnapshot: (id: string) => void;
  loadSnapshotIntoStudio: (id: string) => void;
  setComparePair: (leftId: string, rightId: string) => void;
  fetchLiveWeather: () => Promise<void>;
  selectWeatherPreset: (presetId: Exclude<StormPresetId, 'live'>) => void;
  setRightPanelTab: (tab: 'audit' | 'copilot') => void;
  refreshAiStatus: () => Promise<void>;
  applyValidatedAiAction: (validated: ValidatedAiAction) => boolean;
  setAiProposal: (proposal: AiProposalCandidate | null) => void;
  acceptAiProposal: (candidate?: AiProposalCandidate) => boolean;
  rejectAiProposal: () => void;
}

const initialPreset = HABITAT_PRESETS[0];
const initialMission: MissionConfig = sanitizeMissionConfig(structuredClone(initialPreset.mission));
const initialZones: ZoneNode[] = structuredClone(initialPreset.zones).map((z) =>
  clampZoneToHull(z, initialMission.hull)
);
const initialReport = evaluateHabitat(initialMission, initialZones);
const initialWeather = getStormPreset('quiet_b');
const initialStormStress = evaluateStormShelterStress(
  initialMission,
  initialZones,
  initialReport,
  initialWeather
);

const seedSnapshotA: LayoutSnapshot = {
  id: 'snap-baseline',
  name: 'Cramped Faulty Baseline (Before)',
  timestamp: Date.now() - 120000,
  mission: structuredClone(initialMission),
  zones: structuredClone(initialZones),
  report: initialReport,
};

const issPreset = HABITAT_PRESETS[1];
const issMission = sanitizeMissionConfig(structuredClone(issPreset.mission));
const issZones = structuredClone(issPreset.zones).map((z) => clampZoneToHull(z, issMission.hull));
const issReport = evaluateHabitat(issMission, issZones);

const seedSnapshotB: LayoutSnapshot = {
  id: 'snap-iss-heritage',
  name: 'ISS Destiny / Node Reference',
  timestamp: Date.now() - 60000,
  mission: issMission,
  zones: issZones,
  report: issReport,
};

function loadPersistedSnapshots(): LayoutSnapshot[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return [seedSnapshotA, seedSnapshotB];
    }
    const raw = window.localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) return [seedSnapshotA, seedSnapshotB];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [seedSnapshotA, seedSnapshotB];
    }
    const rebuilt: LayoutSnapshot[] = [];
    for (const item of parsed.slice(0, 24)) {
      if (!item || typeof item.id !== 'string' || !item.mission || !Array.isArray(item.zones)) {
        continue;
      }
      const m = sanitizeMissionConfig(item.mission);
      const zs = (item.zones as unknown[])
        .map((z, idx) => sanitizeZoneNode(z, m.hull, idx))
        .filter((z): z is ZoneNode => z !== null);
      if (zs.length === 0 && item.zones.length > 0) continue;
      const rep = evaluateHabitat(m, zs);
      rebuilt.push({
        schemaVersion: Number(item.schemaVersion) || 2,
        id: item.id,
        name: String(item.name || m.name).slice(0, 60),
        timestamp: Number(item.timestamp) || Date.now(),
        mission: m,
        zones: zs,
        report: rep,
      });
    }
    if (rebuilt.length >= 2) return rebuilt;
    return [seedSnapshotA, seedSnapshotB];
  } catch {
    return [seedSnapshotA, seedSnapshotB];
  }
}

function persistSnapshots(snapshots: LayoutSnapshot[]) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const compact = snapshots.slice(-24).map((s) => ({
      schemaVersion: 2,
      id: s.id,
      name: s.name,
      timestamp: s.timestamp,
      mission: s.mission,
      zones: s.zones,
    }));
    window.localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

const initialSnapshots = loadPersistedSnapshots();

interface PersistedWorkspaceState {
  schemaVersion?: number;
  activePresetId: string;
  mission: MissionConfig;
  zones: ZoneNode[];
  activeDeck: number;
  customTemplates: CustomZoneTemplate[];
}

function sanitizeCustomTemplate(raw: unknown, idx: number): CustomZoneTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 36) : '';
  if (!label) return null;
  return {
    id:
      typeof obj.id === 'string' && obj.id.trim().length > 0
        ? obj.id.trim().slice(0, 64)
        : `ctpl-restored-${idx}`,
    label,
    width: Math.max(1.0, Math.min(6.0, snapToGrid(Number(obj.width ?? 2.0)))),
    height: Math.max(1.0, Math.min(5.0, snapToGrid(Number(obj.height ?? 1.75)))),
    noiseEmitDba: Math.round(Math.max(20, Math.min(85, Number(obj.noiseEmitDba ?? 46)))),
    illuminanceLux: Math.round(Math.max(25, Math.min(750, Number(obj.illuminanceLux ?? 250)))),
    isWaterMassShield: Boolean(obj.isWaterMassShield),
    color: typeof obj.color === 'string' && obj.color.trim() ? obj.color.slice(0, 24) : '#6366f1',
  };
}

function loadPersistedWorkspace(): PersistedWorkspaceState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !parsed.mission || !Array.isArray(parsed.zones)) {
      return null;
    }
    const mission = sanitizeMissionConfig(parsed.mission as MissionConfig);
    const zones = (parsed.zones as unknown[])
      .map((z, idx) => sanitizeZoneNode(z, mission.hull, idx))
      .filter((z): z is ZoneNode => z !== null);
    if (zones.length === 0 && (parsed.zones as unknown[]).length > 0) return null;

    const presetIdRaw = typeof parsed.activePresetId === 'string' ? parsed.activePresetId : '';
    const activePresetId = HABITAT_PRESETS.some((p) => p.id === presetIdRaw)
      ? presetIdRaw
      : initialPreset.id;
    const activeDeck = Math.max(
      0,
      Math.min(mission.hull.decks - 1, Math.round(Number(parsed.activeDeck ?? 0) || 0))
    );
    const customTemplates = Array.isArray(parsed.customTemplates)
      ? (parsed.customTemplates as unknown[])
          .map((tpl, idx) => sanitizeCustomTemplate(tpl, idx))
          .filter((t): t is CustomZoneTemplate => t !== null)
      : [];

    return {
      schemaVersion: 2,
      activePresetId,
      mission,
      zones,
      activeDeck,
      customTemplates,
    };
  } catch {
    return null;
  }
}

let pendingWorkspaceSave: PersistedWorkspaceState | null = null;
let workspaceSaveTimer: ReturnType<typeof setTimeout> | null = null;
let lastMissionHistoryTs = 0;

function flushWorkspaceSaveNow(ws: PersistedWorkspaceState | null) {
  if (!ws) return;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify({ ...ws, schemaVersion: 2 })
    );
  } catch {
    // Ignore storage quota or private-mode errors cleanly
  }
}

function persistWorkspace(ws: PersistedWorkspaceState) {
  pendingWorkspaceSave = ws;
  if (typeof window === 'undefined') return;
  if (workspaceSaveTimer !== null) {
    clearTimeout(workspaceSaveTimer);
  }
  workspaceSaveTimer = setTimeout(() => {
    workspaceSaveTimer = null;
    const next = pendingWorkspaceSave;
    pendingWorkspaceSave = null;
    flushWorkspaceSaveNow(next);
  }, 80);
}

if (typeof window !== 'undefined') {
  const flushOnUnload = () => {
    if (workspaceSaveTimer !== null) {
      clearTimeout(workspaceSaveTimer);
      workspaceSaveTimer = null;
    }
    if (pendingWorkspaceSave) {
      const next = pendingWorkspaceSave;
      pendingWorkspaceSave = null;
      flushWorkspaceSaveNow(next);
    }
  };
  window.addEventListener('pagehide', flushOnUnload);
  window.addEventListener('beforeunload', flushOnUnload);
}

const restoredWorkspace = loadPersistedWorkspace();
const bootPresetId = restoredWorkspace?.activePresetId ?? initialPreset.id;
const bootMission = restoredWorkspace?.mission ?? initialMission;
const bootZones = restoredWorkspace?.zones ?? initialZones;
const bootActiveDeck = restoredWorkspace?.activeDeck ?? 0;
const bootCustomTemplates = restoredWorkspace?.customTemplates ?? [];
const bootReport = restoredWorkspace
  ? evaluateHabitat(bootMission, bootZones)
  : initialReport;
const bootStormStress = restoredWorkspace
  ? evaluateStormShelterStress(bootMission, bootZones, bootReport, initialWeather)
  : initialStormStress;

function recompute(
  mission: MissionConfig,
  zones: ZoneNode[],
  weather: SpaceWeatherTelemetry,
  activeDrill: DrillScenario = 'none',
  breachRect: SealedHazardRect | null = null
) {
  const report = evaluateHabitat(mission, zones, {
    sealedRects: activeDrill === 'hull_breach' && breachRect ? [breachRect] : [],
    eclssFanFailure: activeDrill === 'eclss_failure',
  });
  const stormStress = evaluateStormShelterStress(mission, zones, report, weather);
  return { report, stormStress };
}

function buildBreachSealRect(
  mission: MissionConfig,
  zones: ZoneNode[],
  activeDeck: number,
  selectedZoneId: string | null
): { zoneId: string | null; rect: SealedHazardRect } {
  const { width, depth, wall } = getHullBounds(mission.hull);
  const deckZones = zones.filter((z) => z.deck === activeDeck);
  const picked =
    (selectedZoneId ? deckZones.find((z) => z.id === selectedZoneId) : null) ??
    deckZones.find((z) => z.type !== 'airlock' && z.type !== 'crew_quarters') ??
    null;

  if (picked) {
    // Seal the breached compartment plus a 0.65m corridor pressure-door apron so A* routes around it
    const towardsMid = picked.y + picked.height / 2 < depth / 2 ? 0.65 : -0.65;
    const minY = Math.max(wall + 0.1, Math.min(picked.y, picked.y + towardsMid));
    const maxY = Math.min(
      depth - wall - 0.1,
      Math.max(picked.y + picked.height, picked.y + picked.height + towardsMid)
    );
    return {
      zoneId: picked.id,
      rect: {
        deck: activeDeck,
        x: snapToGrid(picked.x),
        y: snapToGrid(minY),
        width: snapToGrid(picked.width),
        height: snapToGrid(Math.max(1.0, maxY - minY)),
      },
    };
  }

  return {
    zoneId: null,
    rect: {
      deck: activeDeck,
      x: snapToGrid(width * 0.45),
      y: snapToGrid(depth * 0.5 - 0.5),
      width: 1.5,
      height: 1.0,
    },
  };
}

function pushHistory(state: HabitatState): HistoryEntry[] {
  const entry: HistoryEntry = {
    mission: structuredClone(state.mission),
    zones: structuredClone(state.zones),
  };
  return [...state.past.slice(-49), entry];
}

function findOpenPlacement(
  mission: MissionConfig,
  zones: ZoneNode[],
  deck: number,
  w: number,
  h: number
): { x: number; y: number } {
  const { width, depth, wall } = getHullBounds(mission.hull);
  const preset = mission.hull.footprintPreset ?? 'legacy_hull';
  const resolved = getResolvedFootprint(mission.hull);
  const uBounds = resolved.usableBounds;
  const startX = preset === 'legacy_hull' ? snapToGrid(wall + 0.25) : snapToGrid(uBounds.minX);
  const endX = preset === 'legacy_hull' ? width - wall - w : uBounds.maxX - w;
  const startY = preset === 'legacy_hull' ? snapToGrid(wall + 0.25) : snapToGrid(uBounds.minY);
  const endY = preset === 'legacy_hull' ? depth - wall - h : uBounds.maxY - h;
  const stepX = uBounds.width > 22 ? 0.5 : 0.25;
  const stepY = uBounds.depth > 16 ? 0.5 : 0.25;
  const deckZones = zones.filter((z) => z.deck === deck);

  for (let y = startY; y <= endY + 0.01; y += stepY) {
    for (let x = startX; x <= endX + 0.01; x += stepX) {
      const sx = snapToGrid(x);
      const sy = snapToGrid(y);
      if (!isRectInsideHull(sx, sy, w, h, mission.hull)) continue;
      const probe: ZoneNode = {
        id: '__probe__',
        type: 'storage',
        label: '',
        deck,
        x: sx,
        y: sy,
        width: w,
        height: h,
        zHeight: 2.2,
        rotation: 0,
      };
      if (deckZones.every((other) => getRectOverlapArea(probe, other) < 0.01)) {
        return { x: sx, y: sy };
      }
    }
  }
  const anchor = findInteriorAnchor(resolved.usableOuter, resolved.usableHoles, {
    x: (startX + endX) / 2,
    y: (startY + endY) / 2,
  });
  return {
    x: snapToGrid(Math.max(uBounds.minX, anchor.x - w / 2)),
    y: snapToGrid(Math.max(uBounds.minY, anchor.y - h / 2)),
  };
}

const DEFAULT_OUTLINE_EDITOR_STATE: OutlineEditorState = {
  active: false,
  mode: 'edit_vertices',
  outer: [],
  holes: [],
  activeHoleIndex: null,
  draftPoints: [],
  gridSnapM: 0.25,
  past: [],
  future: [],
};

function mergeHullPatch(current: HullGeometry, partial: Partial<HullGeometry>): HullGeometry {
  const nextRaw: HullGeometry = { ...current, ...partial };
  const preset = nextRaw.footprintPreset ?? 'legacy_hull';
  if (
    (preset === 'legacy_hull' && nextRaw.type === 'surface_dome') ||
    preset === 'circle'
  ) {
    nextRaw.length = nextRaw.diameter;
  } else if (
    current.type === 'surface_dome' &&
    partial.type &&
    partial.type !== 'surface_dome' &&
    !partial.length
  ) {
    nextRaw.length = Math.max(12.0, nextRaw.diameter * 1.8);
  } else if (partial.footprintPreset && partial.footprintPreset !== 'custom_polygon') {
    // Switching to parametric preset clears stale freeform outline
    delete nextRaw.customOutline;
  }
  if (partial.footprintPreset === 'custom_polygon' && !nextRaw.customOutline) {
    const resolved = getResolvedFootprint(current);
    nextRaw.customOutline = resolved.outer.map((p) => ({ ...p }));
  }
  if (typeof partial.totalHeight === 'number' && partial.deckHeight === undefined) {
    const decks = Math.max(1, nextRaw.decks || 1);
    nextRaw.deckHeight = Number((partial.totalHeight / decks).toFixed(2));
  }
  if (typeof partial.deckHeight === 'number') {
    const decks = Math.max(1, nextRaw.decks || 1);
    nextRaw.totalHeight = Number((partial.deckHeight * decks).toFixed(2));
  }
  return nextRaw;
}

export const useHabitatStore = create<HabitatState>((set, get) => ({
  activePresetId: bootPresetId,
  mission: bootMission,
  zones: bootZones,
  report: bootReport,

  pendingHullPreview: null,
  hullValidationError: null,
  outlineEditor: DEFAULT_OUTLINE_EDITOR_STATE,

  activeDeck: bootActiveDeck,
  activeView: 'studio',
  viewportMode: '2d',
  leftSidebarCollapsed: false,
  rightSidebarCollapsed: false,
  mobileDrawer: 'none',
  selectedZoneId: null,
  highlightedZoneIds: [],
  focusPulseTick: 0,

  walkPointA: null,
  walkPointB: null,
  walkRouteTick: 0,

  showEgressOverlay: true,
  showHazardOverlay: true,
  showAirflowOverlay: false,
  showOrientationCues: true,
  lightingMode: 'day',

  judgeTourActive: false,
  judgeTourStep: 0,
  auditModalOpen: false,

  activeDrill: 'none',
  breachedZoneId: null,
  breachRect: null,

  crewScheduleOpen: false,
  crewScheduleHour: 21.0,
  crewSchedulePlaying: false,

  customTemplates: bootCustomTemplates,
  customModalOpen: false,
  budgetModalOpen: false,

  past: [],
  future: [],
  lastOptimization: null,
  lastRuleFix: null,

  rightPanelTab: 'audit',
  aiStatus: null,
  aiProposal: null,

  snapshots: initialSnapshots,
  compareIds: [initialSnapshots[0]?.id ?? seedSnapshotA.id, LIVE_SNAPSHOT_ID],

  weather: initialWeather,
  weatherLoading: false,
  stormStress: bootStormStress,

  loadPreset: (presetId) => {
    lastMissionHistoryTs = 0;
    const preset = HABITAT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const state = get();
    const mission = sanitizeMissionConfig(structuredClone(preset.mission));
    const zones = structuredClone(preset.zones).map((z) => clampZoneToHull(z, mission.hull));
    const { report, stormStress } = recompute(mission, zones, state.weather);

    // Ensure starting baseline snapshot for this preset is ready for "Before vs. After" Compare Card
    const presetSnapId = `snap-preset-${preset.id}`;
    const baselineSnap: LayoutSnapshot = {
      id: presetSnapId,
      name: `${preset.name} (Baseline)`,
      timestamp: Date.now(),
      mission: structuredClone(mission),
      zones: structuredClone(zones),
      report,
    };
    const nextSnapshots = [
      ...state.snapshots.filter((s) => s.id !== presetSnapId),
      baselineSnap,
    ];

    set({
      activePresetId: presetId,
      mission,
      zones,
      report,
      stormStress,
      snapshots: nextSnapshots,
      compareIds: [presetSnapId, LIVE_SNAPSHOT_ID],
      activeDeck: 0,
      selectedZoneId: null,
      highlightedZoneIds: [],
      walkPointA: null,
      walkPointB: null,
      activeDrill: 'none',
      breachedZoneId: null,
      breachRect: null,
      lightingMode: 'day',
      lastOptimization: null,
      lastRuleFix: null,
      past: pushHistory(state),
      future: [],
    });
  },

  updateMission: (partial) => {
    const state = get();
    const mission = sanitizeMissionConfig({ ...state.mission, ...partial });
    if (
      mission.crewSize === state.mission.crewSize &&
      mission.durationDays === state.mission.durationDays &&
      mission.gravity === state.mission.gravity &&
      mission.name === state.mission.name &&
      !('resources' in partial) &&
      !('materials' in partial)
    ) {
      return;
    }
    const now = Date.now();
    const coalesceHistory =
      state.past.length > 0 &&
      state.future.length === 0 &&
      now - lastMissionHistoryTs < 350;
    lastMissionHistoryTs = now;
    const { report, stormStress } = recompute(
      mission,
      state.zones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    set({
      mission,
      report,
      stormStress,
      lastOptimization: null,
      past: coalesceHistory ? state.past : pushHistory(state),
      future: [],
    });
  },

  updateHull: (partial) => {
    const state = get();
    const candidateRaw = mergeHullPatch(state.mission.hull, partial);
    const check = validateHullEditInput(candidateRaw);
    if (!check.valid) {
      set({ hullValidationError: check.errors.join(' ') });
      return;
    }
    const { mission, zones: nextZones } = applyHullResolution(
      state.mission,
      state.zones,
      check.hull,
      'relocate_unlocked'
    );
    const activeDeck = Math.min(state.activeDeck, mission.hull.decks - 1);
    const { report, stormStress } = recompute(mission, nextZones, state.weather);
    set({
      mission,
      zones: nextZones,
      activeDeck,
      pendingHullPreview: null,
      hullValidationError: null,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  requestHullChange: (partial) => {
    const state = get();
    const candidateRaw = mergeHullPatch(state.mission.hull, partial);
    const preview = previewHullChange(state.mission, state.zones, candidateRaw);
    if (!preview.valid) {
      set({ hullValidationError: preview.errors.join(' '), pendingHullPreview: null });
      return { ok: false, errors: preview.errors };
    }
    if (preview.invalidZoneIds.length === 0) {
      const mission = sanitizeMissionConfig({ ...state.mission, hull: preview.proposedHull });
      const activeDeck = Math.min(state.activeDeck, mission.hull.decks - 1);
      const { report, stormStress } = recompute(mission, state.zones, state.weather);
      set({
        mission,
        activeDeck,
        pendingHullPreview: null,
        hullValidationError: null,
        report,
        stormStress,
        past: pushHistory(state),
        future: [],
      });
      return { ok: true, errors: [] };
    }
    set({ pendingHullPreview: preview, hullValidationError: null });
    return { ok: true, errors: [] };
  },

  confirmHullChange: (strategy) => {
    const state = get();
    const preview = state.pendingHullPreview;
    if (!preview || !preview.valid) return;
    const { mission, zones: nextZones } = applyHullResolution(
      state.mission,
      state.zones,
      preview.proposedHull,
      strategy
    );
    const activeDeck = Math.min(state.activeDeck, mission.hull.decks - 1);
    const { report, stormStress } = recompute(mission, nextZones, state.weather);
    set({
      mission,
      zones: nextZones,
      activeDeck,
      pendingHullPreview: null,
      hullValidationError: null,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  cancelHullPreview: () => set({ pendingHullPreview: null, hullValidationError: null }),
  clearHullValidationError: () => set({ hullValidationError: null }),

  openOutlineEditor: (mode = 'edit_vertices') => {
    const state = get();
    const resolved = getResolvedFootprint(state.mission.hull);
    set({
      hullValidationError: null,
      pendingHullPreview: null,
      outlineEditor: {
        active: true,
        mode,
        outer: resolved.outer.map((p) => ({ ...p })),
        holes: resolved.holes.map((h) => h.map((p) => ({ ...p }))),
        activeHoleIndex: resolved.holes.length > 0 ? 0 : null,
        draftPoints: [],
        gridSnapM: 0.25,
        past: [],
        future: [],
      },
    });
  },

  closeOutlineEditor: () =>
    set((s) => ({
      hullValidationError: null,
      outlineEditor: { ...s.outlineEditor, active: false, draftPoints: [] },
    })),

  setOutlineEditorMode: (mode) =>
    set((s) => ({
      hullValidationError: null,
      outlineEditor: {
        ...s.outlineEditor,
        mode,
        draftPoints: [],
      },
    })),

  setOutlineActiveHoleIndex: (idx) =>
    set((s) => ({
      outlineEditor: { ...s.outlineEditor, activeHoleIndex: idx },
    })),

  setOutlineGridSnap: (snapM) =>
    set((s) => ({
      outlineEditor: { ...s.outlineEditor, gridSnapM: snapM > 0 ? snapM : 0 },
    })),

  addOutlineDraftVertex: (pt) => {
    const state = get();
    const oe = state.outlineEditor;
    if (!oe.active || (oe.mode !== 'draw_outer' && oe.mode !== 'draw_hole')) return;
    const snap = (v: number) =>
      oe.gridSnapM > 0 ? Number((Math.round(v / oe.gridSnapM) * oe.gridSnapM).toFixed(3)) : Number(v.toFixed(3));
    const nx = snap(pt.x);
    const ny = snap(pt.y);
    if (oe.draftPoints.length >= 3) {
      const first = oe.draftPoints[0];
      if (Math.hypot(nx - first.x, ny - first.y) <= 0.45) {
        get().finishOutlineDraftPolygon();
        return;
      }
    }
    const last = oe.draftPoints[oe.draftPoints.length - 1];
    if (last && Math.hypot(nx - last.x, ny - last.y) < 0.15) return;
    set({
      outlineEditor: {
        ...oe,
        draftPoints: [...oe.draftPoints, { x: nx, y: ny }],
      },
    });
  },

  undoOutlineDraftPoint: () =>
    set((s) => ({
      outlineEditor: {
        ...s.outlineEditor,
        draftPoints: s.outlineEditor.draftPoints.slice(0, -1),
      },
    })),

  finishOutlineDraftPolygon: () => {
    const state = get();
    const oe = state.outlineEditor;
    if (oe.draftPoints.length < 3) {
      set({ hullValidationError: 'A closed outline or hole needs at least 3 vertices.' });
      return;
    }
    const prevSnap: OutlineEditorSnapshot = {
      outer: structuredClone(oe.outer),
      holes: structuredClone(oe.holes),
    };
    if (oe.mode === 'draw_outer') {
      set({
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          mode: 'edit_vertices',
          outer: oe.draftPoints.map((p) => ({ ...p })),
          draftPoints: [],
          past: [...oe.past.slice(-29), prevSnap],
          future: [],
        },
      });
    } else if (oe.mode === 'draw_hole') {
      const nextHoles = [...oe.holes, oe.draftPoints.map((p) => ({ ...p }))];
      set({
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          mode: 'edit_holes',
          holes: nextHoles,
          activeHoleIndex: nextHoles.length - 1,
          draftPoints: [],
          past: [...oe.past.slice(-29), prevSnap],
          future: [],
        },
      });
    }
  },

  moveOutlineVertex: (kind, holeIdx, vertexIdx, pt) =>
    set((s) => {
      const oe = s.outlineEditor;
      const snap = (v: number) =>
        oe.gridSnapM > 0 ? Number((Math.round(v / oe.gridSnapM) * oe.gridSnapM).toFixed(3)) : Number(v.toFixed(3));
      const nextPt = { x: snap(pt.x), y: snap(pt.y) };
      const prevSnap: OutlineEditorSnapshot = {
        outer: structuredClone(oe.outer),
        holes: structuredClone(oe.holes),
      };
      if (kind === 'outer') {
        if (vertexIdx < 0 || vertexIdx >= oe.outer.length) return {};
        const nextOuter = oe.outer.map((v, i) => (i === vertexIdx ? nextPt : v));
        return {
          hullValidationError: null,
          outlineEditor: {
            ...oe,
            outer: nextOuter,
            past: [...oe.past.slice(-29), prevSnap],
            future: [],
          },
        };
      }
      if (holeIdx < 0 || holeIdx >= oe.holes.length) return {};
      const targetHole = oe.holes[holeIdx];
      if (vertexIdx < 0 || vertexIdx >= targetHole.length) return {};
      const nextHoles = oe.holes.map((h, hi) =>
        hi === holeIdx ? h.map((v, vi) => (vi === vertexIdx ? nextPt : v)) : h
      );
      return {
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          holes: nextHoles,
          past: [...oe.past.slice(-29), prevSnap],
          future: [],
        },
      };
    }),

  insertOutlineVertex: (kind, holeIdx, afterIdx, pt) =>
    set((s) => {
      const oe = s.outlineEditor;
      const snap = (v: number) =>
        oe.gridSnapM > 0 ? Number((Math.round(v / oe.gridSnapM) * oe.gridSnapM).toFixed(3)) : Number(v.toFixed(3));
      const newPt = { x: snap(pt.x), y: snap(pt.y) };
      const prevSnap: OutlineEditorSnapshot = {
        outer: structuredClone(oe.outer),
        holes: structuredClone(oe.holes),
      };
      if (kind === 'outer') {
        const nextOuter = [...oe.outer];
        nextOuter.splice(afterIdx + 1, 0, newPt);
        return {
          hullValidationError: null,
          outlineEditor: {
            ...oe,
            outer: nextOuter,
            past: [...oe.past.slice(-29), prevSnap],
            future: [],
          },
        };
      }
      if (holeIdx < 0 || holeIdx >= oe.holes.length) return {};
      const nextHoles = oe.holes.map((h, hi) => {
        if (hi !== holeIdx) return h;
        const copy = [...h];
        copy.splice(afterIdx + 1, 0, newPt);
        return copy;
      });
      return {
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          holes: nextHoles,
          past: [...oe.past.slice(-29), prevSnap],
          future: [],
        },
      };
    }),

  deleteOutlineVertex: (kind, holeIdx, vertexIdx) =>
    set((s) => {
      const oe = s.outlineEditor;
      const prevSnap: OutlineEditorSnapshot = {
        outer: structuredClone(oe.outer),
        holes: structuredClone(oe.holes),
      };
      if (kind === 'outer') {
        if (oe.outer.length <= 3) return {};
        return {
          hullValidationError: null,
          outlineEditor: {
            ...oe,
            outer: oe.outer.filter((_, i) => i !== vertexIdx),
            past: [...oe.past.slice(-29), prevSnap],
            future: [],
          },
        };
      }
      if (holeIdx < 0 || holeIdx >= oe.holes.length) return {};
      const targetHole = oe.holes[holeIdx];
      if (targetHole.length <= 3) return {};
      return {
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          holes: oe.holes.map((h, hi) =>
            hi === holeIdx ? h.filter((_, vi) => vi !== vertexIdx) : h
          ),
          past: [...oe.past.slice(-29), prevSnap],
          future: [],
        },
      };
    }),

  deleteOutlineHole: (holeIdx) =>
    set((s) => {
      const oe = s.outlineEditor;
      if (holeIdx < 0 || holeIdx >= oe.holes.length) return {};
      const prevSnap: OutlineEditorSnapshot = {
        outer: structuredClone(oe.outer),
        holes: structuredClone(oe.holes),
      };
      const nextHoles = oe.holes.filter((_, i) => i !== holeIdx);
      return {
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          holes: nextHoles,
          activeHoleIndex: nextHoles.length > 0 ? Math.max(0, holeIdx - 1) : null,
          past: [...oe.past.slice(-29), prevSnap],
          future: [],
        },
      };
    }),

  setOutlineRingCoords: (kind, holeIdx, points) =>
    set((s) => {
      const oe = s.outlineEditor;
      const prevSnap: OutlineEditorSnapshot = {
        outer: structuredClone(oe.outer),
        holes: structuredClone(oe.holes),
      };
      if (kind === 'outer') {
        return {
          hullValidationError: null,
          outlineEditor: {
            ...oe,
            outer: points.map((p) => ({ ...p })),
            past: [...oe.past.slice(-29), prevSnap],
            future: [],
          },
        };
      }
      if (holeIdx < 0 || holeIdx >= oe.holes.length) return {};
      return {
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          holes: oe.holes.map((h, hi) => (hi === holeIdx ? points.map((p) => ({ ...p })) : h)),
          past: [...oe.past.slice(-29), prevSnap],
          future: [],
        },
      };
    }),

  undoOutlineEdit: () =>
    set((s) => {
      const oe = s.outlineEditor;
      if (oe.past.length === 0) return {};
      const prev = oe.past[oe.past.length - 1];
      const cur: OutlineEditorSnapshot = {
        outer: structuredClone(oe.outer),
        holes: structuredClone(oe.holes),
      };
      return {
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          outer: prev.outer,
          holes: prev.holes,
          past: oe.past.slice(0, -1),
          future: [cur, ...oe.future.slice(0, 29)],
        },
      };
    }),

  redoOutlineEdit: () =>
    set((s) => {
      const oe = s.outlineEditor;
      if (oe.future.length === 0) return {};
      const next = oe.future[0];
      const cur: OutlineEditorSnapshot = {
        outer: structuredClone(oe.outer),
        holes: structuredClone(oe.holes),
      };
      return {
        hullValidationError: null,
        outlineEditor: {
          ...oe,
          outer: next.outer,
          holes: next.holes,
          past: [...oe.past.slice(-29), cur],
          future: oe.future.slice(1),
        },
      };
    }),

  applyOutlineEditor: () => {
    const state = get();
    const oe = state.outlineEditor;
    const normalized = normalizeCustomPolygons(oe.outer, oe.holes);
    const b = ringBounds(normalized.outer);
    const candidateHull: HullGeometry = {
      ...state.mission.hull,
      footprintPreset: 'custom_polygon',
      customOutline: normalized.outer,
      holes: normalized.holes,
      length: Number(Math.max(3.0, Math.min(40.0, b.width)).toFixed(2)),
      diameter: Number(Math.max(3.0, Math.min(40.0, b.depth)).toFixed(2)),
    };
    const res = get().requestHullChange(candidateHull);
    if (res.ok) {
      set((s) => ({
        outlineEditor: { ...s.outlineEditor, active: false, draftPoints: [] },
      }));
    }
    return res;
  },

  initResourcesPreset: (preset) => {
    const state = get();
    const resources =
      preset === 'open_loop_table1'
        ? createOpenLoopBaselineResources(state.mission.crewSize, state.mission.durationDays)
        : createRegenerativeStudyResources(state.mission.crewSize, state.mission.durationDays);
    const mission = sanitizeMissionConfig({ ...state.mission, resources });
    const { report, stormStress } = recompute(mission, state.zones, state.weather);
    set({
      mission,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  updateResources: (partial) => {
    const state = get();
    const base =
      state.mission.resources ??
      createOpenLoopBaselineResources(state.mission.crewSize, state.mission.durationDays);
    const nextRes: MissionResourcesConfig = {
      ...base,
      ...partial,
      configured: partial.configured ?? true,
    };
    const mission = sanitizeMissionConfig({ ...state.mission, resources: nextRes });
    const { report, stormStress } = recompute(mission, state.zones, state.weather);
    set({
      mission,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  clearResourcesConfig: () => {
    const state = get();
    const { resources: _omit, ...restMission } = state.mission;
    const mission = sanitizeMissionConfig(restMission);
    const { report, stormStress } = recompute(mission, state.zones, state.weather);
    set({
      mission,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  setBudgetModalOpen: (open) => set({ budgetModalOpen: open }),

  updateMaterials: (partial) => {
    const state = get();
    const base = state.mission.materials ?? DEFAULT_MATERIALS_CONFIG;
    const nextMaterials: HabitatMaterialsConfig = {
      ...base,
      ...partial,
    };
    const mission = sanitizeMissionConfig({ ...state.mission, materials: nextMaterials });
    const { report, stormStress } = recompute(mission, state.zones, state.weather);
    set({
      mission,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  clearMaterialsConfig: () => {
    const state = get();
    const { materials: _omit, ...restMission } = state.mission;
    const mission = sanitizeMissionConfig(restMission);
    const { report, stormStress } = recompute(mission, state.zones, state.weather);
    set({
      mission,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  applyBudgetDesign: (rawMission, rawZones, snapshotLabel) => {
    const state = get();
    const mission = sanitizeMissionConfig(structuredClone(rawMission));
    const zones = structuredClone(rawZones).map((z) => clampZoneToHull(z, mission.hull));
    const { report, stormStress } = recompute(mission, zones, state.weather);
    if (report.costBreakdown.withinBudget !== true) {
      return { ok: false, error: 'The final layout could not be verified within the budget cap. Review the target or choose another option.' };
    }
    if (report.resources.status !== 'adequate') {
      return { ok: false, error: 'The final layout did not meet the modeled resource requirements. Choose another design or review the mission inputs.' };
    }
    if (!report.geometryValid || report.nhvPerCrewM3 < report.requiredNhvPerCrewM3 ||
        report.violations.some((v) => v.id === 'geom-overlap' || v.id === 'geom-oob')) {
      return { ok: false, error: 'The final layout failed its geometry or usable volume checks. Choose another design or adjust the habitat shape.' };
    }
    const beforeSnap: LayoutSnapshot = {
      schemaVersion: 2,
      id: `snap-${Date.now().toString(36)}-pre-budget`,
      name: `Pre-Budget (${state.mission.name}, ${state.report.score}/100)`,
      timestamp: Date.now(),
      mission: structuredClone(state.mission),
      zones: structuredClone(state.zones),
      report: state.report,
    };
    const afterSnap: LayoutSnapshot = {
      schemaVersion: 2,
      id: `snap-${Date.now().toString(36)}-budget`,
      name: snapshotLabel?.trim() || `${mission.name} (${report.score}/100)`,
      timestamp: Date.now() + 1,
      mission: structuredClone(mission),
      zones: structuredClone(zones),
      report,
    };
    const snapshots = [...state.snapshots, beforeSnap, afterSnap];
    persistSnapshots(snapshots);
    set({
      mission,
      zones,
      report,
      stormStress,
      snapshots,
      compareIds: [beforeSnap.id, LIVE_SNAPSHOT_ID],
      activeDeck: 0,
      selectedZoneId: null,
      highlightedZoneIds: [],
      pendingHullPreview: null,
      hullValidationError: null,
      outlineEditor: { ...DEFAULT_OUTLINE_EDITOR_STATE },
      activeView: 'studio',
      viewportMode: '2d',
      lastOptimization: null,
      lastRuleFix: null,
      budgetModalOpen: false,
      mobileDrawer: 'none',
      past: pushHistory(state),
      future: [],
    });
    return { ok: true };
  },

  addResupplyEvent: (ev) => {
    const state = get();
    const base =
      state.mission.resources ??
      createOpenLoopBaselineResources(state.mission.crewSize, state.mission.durationDays);
    const newEv: ResupplyEvent = {
      ...ev,
      id: `rs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    };
    get().updateResources({
      resupplyEvents: [...(base.resupplyEvents ?? []), newEv],
    });
  },

  removeResupplyEvent: (id) => {
    const state = get();
    if (!state.mission.resources) return;
    get().updateResources({
      resupplyEvents: (state.mission.resources.resupplyEvents ?? []).filter((e) => e.id !== id),
    });
  },

  exportWorkspaceJson: () => {
    const state = get();
    return JSON.stringify(
      {
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        activePresetId: state.activePresetId,
        activeDeck: state.activeDeck,
        mission: state.mission,
        zones: state.zones,
        customTemplates: state.customTemplates,
      },
      null,
      2
    );
  },

  importWorkspaceJson: (jsonText) => {
    try {
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || !parsed.mission || !Array.isArray(parsed.zones)) {
        return { ok: false, error: 'Invalid workspace JSON: missing mission or zones array.' };
      }
      const rawMission = parsed.mission as MissionConfig;
      const hullCheck = validateHullEditInput(rawMission.hull);
      if (!hullCheck.valid) {
        return { ok: false, error: `Invalid imported hull geometry: ${hullCheck.errors.join(' ')}` };
      }
      const mission = sanitizeMissionConfig({ ...rawMission, hull: hullCheck.hull });
      const zones = (parsed.zones as unknown[])
        .map((z, idx) => sanitizeZoneNode(z, mission.hull, idx))
        .filter((z): z is ZoneNode => z !== null);
      const state = get();
      const activeDeck = Math.max(
        0,
        Math.min(mission.hull.decks - 1, Math.round(Number(parsed.activeDeck ?? 0) || 0))
      );
      const { report, stormStress } = recompute(mission, zones, state.weather);
      set({
        mission,
        zones,
        activeDeck,
        pendingHullPreview: null,
        hullValidationError: null,
        selectedZoneId: null,
        highlightedZoneIds: [],
        report,
        stormStress,
        past: pushHistory(state),
        future: [],
      });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to parse JSON workspace file.',
      };
    }
  },

  addZone: (type, x, y) => {
    const state = get();
    const cat = ZONE_CATALOG[type];
    if (!cat) return;
    const pos =
      typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
        ? { x: snapToGrid(x), y: snapToGrid(y) }
        : findOpenPlacement(
            state.mission,
            state.zones,
            state.activeDeck,
            cat.defaultWidth,
            cat.defaultHeight
          );
    const count = state.zones.filter((z) => z.type === type).length + 1;
    const rawZone: ZoneNode = {
      id: `${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      type,
      label: count > 1 ? `${cat.label} #${count}` : cat.label,
      deck: state.activeDeck,
      x: pos.x,
      y: pos.y,
      width: cat.defaultWidth,
      height: cat.defaultHeight,
      zHeight: cat.defaultZHeight,
      rotation: 0,
    };
    const newZone = clampZoneToHull(rawZone, state.mission.hull);
    const zones = [...state.zones, newZone];
    const { report, stormStress } = recompute(state.mission, zones, state.weather);
    set({
      zones,
      report,
      stormStress,
      selectedZoneId: newZone.id,
      highlightedZoneIds: [newZone.id],
      mobileDrawer: 'none',
      past: pushHistory(state),
      future: [],
    });
  },

  updateZone: (id, partial, recordHistory = true) => {
    const state = get();
    const zones = state.zones.map((z) =>
      z.id === id ? clampZoneToHull({ ...z, ...partial }, state.mission.hull) : z
    );
    const { report, stormStress } = recompute(state.mission, zones, state.weather);
    set({
      zones,
      report,
      stormStress,
      ...(recordHistory ? { past: pushHistory(state), future: [] } : {}),
    });
  },

  moveZone: (id, x, y, recordHistory = false) => {
    const state = get();
    const target = state.zones.find((z) => z.id === id);
    if (!target || target.locked) return;
    const sx = snapToGrid(x);
    const sy = snapToGrid(y);
    const zones = state.zones.map((z) =>
      z.id === id
        ? clampZoneToHull({ ...z, x: sx, y: sy }, state.mission.hull, {
            allowShrink: false,
            respectLocked: true,
          })
        : z
    );
    const { report, stormStress } = recompute(state.mission, zones, state.weather);
    set({
      zones,
      report,
      stormStress,
      ...(recordHistory ? { past: pushHistory(state), future: [] } : {}),
    });
  },

  resizeZone: (id, width, height, x, y, recordHistory = false) => {
    const state = get();
    const target = state.zones.find((z) => z.id === id);
    if (!target || target.locked) return;
    const zones = state.zones.map((z) => {
      if (z.id !== id) return z;
      const cat = ZONE_CATALOG[z.type] ?? ZONE_CATALOG.storage;
      const nw = Math.max(cat.minWidth, snapToGrid(width));
      const nh = Math.max(cat.minHeight, snapToGrid(height));
      return clampZoneToHull(
        {
          ...z,
          width: nw,
          height: nh,
          x: typeof x === 'number' ? snapToGrid(x) : z.x,
          y: typeof y === 'number' ? snapToGrid(y) : z.y,
        },
        state.mission.hull,
        { allowShrink: false, respectLocked: true }
      );
    });
    const { report, stormStress } = recompute(state.mission, zones, state.weather);
    set({
      zones,
      report,
      stormStress,
      ...(recordHistory ? { past: pushHistory(state), future: [] } : {}),
    });
  },

  commitZoneFrame: (id, x, y, width, height) => {
    const state = get();
    const target = state.zones.find((z) => z.id === id);
    if (!target || target.locked) return;
    const cat = getZoneEffectiveCatalog(target);
    const nextZone = clampZoneToHull(
      {
        ...target,
        x: snapToGrid(x),
        y: snapToGrid(y),
        width: Math.max(cat.minWidth, snapToGrid(width)),
        height: Math.max(cat.minHeight, snapToGrid(height)),
      },
      state.mission.hull,
      { allowShrink: false, respectLocked: true }
    );
    if (
      Math.abs(nextZone.x - target.x) < 0.001 &&
      Math.abs(nextZone.y - target.y) < 0.001 &&
      Math.abs(nextZone.width - target.width) < 0.001 &&
      Math.abs(nextZone.height - target.height) < 0.001
    ) {
      return;
    }
    const zones = state.zones.map((z) => (z.id === id ? nextZone : z));
    const nextBreach =
      state.activeDrill === 'hull_breach'
        ? buildBreachSealRect(state.mission, zones, state.activeDeck, state.breachedZoneId).rect
        : state.breachRect;
    const { report, stormStress } = recompute(
      state.mission,
      zones,
      state.weather,
      state.activeDrill,
      nextBreach
    );
    set({
      zones,
      breachRect: nextBreach,
      report,
      stormStress,
      lastRuleFix: null,
      past: pushHistory(state),
      future: [],
    });
  },

  moveZoneToDeck: (id, targetDeck) => {
    const state = get();
    const target = state.zones.find((z) => z.id === id);
    if (!target || target.locked) return;
    const safeDeck = Math.max(0, Math.min(state.mission.hull.decks - 1, Math.round(targetDeck)));
    if (safeDeck === target.deck) return;

    const candidateDirect = clampZoneToHull({ ...target, deck: safeDeck }, state.mission.hull, {
      allowShrink: false,
      respectLocked: true,
    });
    const deckPeers = state.zones.filter((z) => z.deck === safeDeck && z.id !== id);
    const overlapsOnTargetDeck = deckPeers.some(
      (other) => getRectOverlapArea(candidateDirect, other) > 0.01
    );

    const finalZone = overlapsOnTargetDeck
      ? (() => {
          const openPos = findOpenPlacement(
            state.mission,
            state.zones.filter((z) => z.id !== id),
            safeDeck,
            target.width,
            target.height
          );
          return clampZoneToHull(
            { ...target, deck: safeDeck, x: openPos.x, y: openPos.y },
            state.mission.hull,
            { allowShrink: false, respectLocked: true }
          );
        })()
      : candidateDirect;

    const zones = state.zones.map((z) => (z.id === id ? finalZone : z));
    const { report, stormStress } = recompute(state.mission, zones, state.weather);
    set({
      zones,
      activeDeck: safeDeck,
      selectedZoneId: id,
      highlightedZoneIds: [id],
      walkPointA: null,
      walkPointB: null,
      report,
      stormStress,
      lastRuleFix: null,
      past: pushHistory(state),
      future: [],
    });
  },

  rotateZone: (id) => {
    const state = get();
    const target = state.zones.find((z) => z.id === id);
    if (!target || target.locked) return;
    const zones = state.zones.map((z) => {
      if (z.id !== id) return z;
      const rotated: ZoneNode = {
        ...z,
        width: z.height,
        height: z.width,
        rotation: ((z.rotation + 90) % 360) as 0 | 90 | 180 | 270,
      };
      return clampZoneToHull(rotated, state.mission.hull);
    });
    const { report, stormStress } = recompute(state.mission, zones, state.weather);
    set({
      zones,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  toggleZoneLock: (id) => {
    const state = get();
    const zones = state.zones.map((z) => (z.id === id ? { ...z, locked: !z.locked } : z));
    set({
      zones,
      past: pushHistory(state),
      future: [],
    });
  },

  duplicateZone: (id) => {
    const state = get();
    const src = state.zones.find((z) => z.id === id);
    if (!src) return;
    const targetDeck = state.activeDeck;
    const pos = findOpenPlacement(state.mission, state.zones, targetDeck, src.width, src.height);
    const sameTypeCount = state.zones.filter((z) => z.type === src.type).length + 1;
    const baseCat = getZoneEffectiveCatalog(src);
    const clone: ZoneNode = clampZoneToHull(
      {
        ...src,
        id: `${src.type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        label:
          src.type === 'custom'
            ? `${src.label.replace(/\s*#\d+$/, '')} #${sameTypeCount}`
            : `${baseCat.label} #${sameTypeCount}`,
        deck: targetDeck,
        x: pos.x,
        y: pos.y,
        locked: false,
      },
      state.mission.hull
    );
    const zones = [...state.zones, clone];
    const { report, stormStress } = recompute(
      state.mission,
      zones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    set({
      zones,
      report,
      stormStress,
      selectedZoneId: clone.id,
      highlightedZoneIds: [clone.id],
      activeDeck: targetDeck,
      lastRuleFix: null,
      past: pushHistory(state),
      future: [],
    });
  },

  deleteZone: (id) => {
    const state = get();
    const target = state.zones.find((z) => z.id === id);
    if (!target || target.locked) return;
    const zones = state.zones.filter((z) => z.id !== id);
    const nextBreach =
      state.activeDrill === 'hull_breach'
        ? buildBreachSealRect(
            state.mission,
            zones,
            state.activeDeck,
            state.breachedZoneId === id ? null : state.breachedZoneId
          )
        : { zoneId: state.breachedZoneId, rect: state.breachRect };
    const { report, stormStress } = recompute(
      state.mission,
      zones,
      state.weather,
      state.activeDrill,
      nextBreach.rect
    );
    set({
      zones,
      breachedZoneId: nextBreach.zoneId,
      breachRect: nextBreach.rect,
      report,
      stormStress,
      selectedZoneId: state.selectedZoneId === id ? null : state.selectedZoneId,
      highlightedZoneIds: state.highlightedZoneIds.filter((zid) => zid !== id),
      past: pushHistory(state),
      future: [],
    });
  },

  clearAllZones: () => {
    const state = get();
    if (state.zones.length === 0) return;
    const nextBreach =
      state.activeDrill === 'hull_breach'
        ? buildBreachSealRect(state.mission, [], state.activeDeck, null)
        : { zoneId: null, rect: null };
    const { report, stormStress } = recompute(
      state.mission,
      [],
      state.weather,
      state.activeDrill,
      nextBreach.rect
    );
    set({
      zones: [],
      breachedZoneId: nextBreach.zoneId,
      breachRect: nextBreach.rect,
      walkPointA: null,
      walkPointB: null,
      lastOptimization: null,
      lastRuleFix: null,
      report,
      stormStress,
      selectedZoneId: null,
      highlightedZoneIds: [],
      past: pushHistory(state),
      future: [],
    });
  },

  selectZone: (id) => {
    const state = get();
    if (id && state.activeDrill === 'hull_breach') {
      const sealed = buildBreachSealRect(state.mission, state.zones, state.activeDeck, id);
      const { report, stormStress } = recompute(
        state.mission,
        state.zones,
        state.weather,
        'hull_breach',
        sealed.rect
      );
      set({
        selectedZoneId: id,
        highlightedZoneIds: [id],
        breachedZoneId: sealed.zoneId,
        breachRect: sealed.rect,
        report,
        stormStress,
        walkRouteTick: state.walkRouteTick + 1,
      });
      return;
    }
    const alreadySameHighlight = id
      ? state.highlightedZoneIds.length === 1 && state.highlightedZoneIds[0] === id
      : state.highlightedZoneIds.length === 0;
    if (state.selectedZoneId === id && alreadySameHighlight) {
      return;
    }
    set({ selectedZoneId: id, highlightedZoneIds: id ? [id] : [] });
  },

  highlightZones: (ids, switchDeck = true) => {
    const state = get();
    if (ids.length > 0) {
      const sameDeckMatch = state.zones.find(
        (z) => ids.includes(z.id) && z.deck === state.activeDeck
      );
      const first = sameDeckMatch ?? state.zones.find((z) => z.id === ids[0]);
      set({
        highlightedZoneIds: ids,
        selectedZoneId: first?.id ?? ids[0],
        activeDeck: switchDeck && first ? first.deck : state.activeDeck,
        focusPulseTick: state.focusPulseTick + 1,
        mobileDrawer: 'none',
      });
    } else {
      set({ highlightedZoneIds: [], selectedZoneId: null });
    }
  },

  setWalkPointA: (x, y) => {
    const state = get();
    const deckZones = state.zones.filter((z) => z.deck === state.activeDeck);
    const snapped = snapPointToWalkableFloor(state.mission.hull, deckZones, x, y);
    if (!snapped) return;
    const curRoute = resolveActiveWalkRoute(
      state.mission,
      state.zones,
      state.report,
      state.activeDeck,
      state.walkPointA,
      state.walkPointB
    );
    set({
      walkPointA: snapped,
      walkPointB: state.walkPointB ?? curRoute.pointB,
      walkRouteTick: state.walkRouteTick + 1,
    });
  },

  setWalkPointB: (x, y) => {
    const state = get();
    const deckZones = state.zones.filter((z) => z.deck === state.activeDeck);
    const snapped = snapPointToWalkableFloor(state.mission.hull, deckZones, x, y);
    if (!snapped) return;
    const curRoute = resolveActiveWalkRoute(
      state.mission,
      state.zones,
      state.report,
      state.activeDeck,
      state.walkPointA,
      state.walkPointB
    );
    set({
      walkPointA: state.walkPointA ?? curRoute.pointA,
      walkPointB: snapped,
      selectedZoneId: null,
      highlightedZoneIds: [],
      walkRouteTick: state.walkRouteTick + 1,
    });
  },

  resetWalkPoints: () =>
    set((s) => ({
      walkPointA: null,
      walkPointB: null,
      walkRouteTick: s.walkRouteTick + 1,
    })),

  setActiveDeck: (deck) => {
    const state = get();
    const safeDeck = Math.max(0, Math.min(state.mission.hull.decks - 1, Math.round(deck)));
    set({ activeDeck: safeDeck, walkPointA: null, walkPointB: null });
  },

  setActiveView: (view) => set({ activeView: view, mobileDrawer: 'none' }),
  setViewportMode: (mode) => set({ viewportMode: mode, activeView: 'studio', mobileDrawer: 'none' }),
  toggleLeftSidebar: () => set((s) => ({ leftSidebarCollapsed: !s.leftSidebarCollapsed })),
  toggleRightSidebar: () => set((s) => ({ rightSidebarCollapsed: !s.rightSidebarCollapsed })),
  setMobileDrawer: (drawer) => set({ mobileDrawer: drawer }),
  toggleEgressOverlay: () => set((s) => ({ showEgressOverlay: !s.showEgressOverlay })),
  toggleHazardOverlay: () => set((s) => ({ showHazardOverlay: !s.showHazardOverlay })),
  toggleAirflowOverlay: () => set((s) => ({ showAirflowOverlay: !s.showAirflowOverlay })),
  toggleOrientationCues: () => set((s) => ({ showOrientationCues: !s.showOrientationCues })),
  setLightingMode: (mode) => set({ lightingMode: mode }),

  setJudgeTour: (active, step = 0) => {
    if (!active && get().judgeTourActive && get().judgeTourStep === 8) get().endDrill();
    set({ judgeTourActive: active, judgeTourStep: step });
    if (active) {
      get().runJudgeTourStep(step);
    }
  },

  runJudgeTourStep: (step) => {
    const state = get();
    if (state.judgeTourStep === 8 && step !== 8 && state.activeDrill === 'eclss_failure') state.endDrill();
    set({ judgeTourStep: step, budgetModalOpen: step === 6, mobileDrawer: 'none' });
    if (step >= 4) {
      state.setViewportMode(step === 4 ? '3d' : step === 5 ? 'split' : '2d');
      if (step === 8) state.startDrill('eclss_failure');
      return;
    }
    if (step === 0) {
      state.loadPreset('cramped-faulty-baseline');
      const fresh = get();
      const firstCrit = fresh.report.violations.find((v) => v.severity === 'CRITICAL');
      set({
        activeView: 'studio',
        viewportMode: '2d',
        lightingMode: 'day',
        showHazardOverlay: true,
        showEgressOverlay: true,
        showAirflowOverlay: true,
        highlightedZoneIds: firstCrit?.affectedZoneIds ?? [],
        selectedZoneId: firstCrit?.affectedZoneIds[0] ?? null,
      });
    } else if (step === 1) {
      state.setViewportMode('2d');
      get().runAutoOptimize();
    } else if (step === 2) {
      get().selectWeatherPreset('extreme_x10');
      set({ activeView: 'weather' });
    } else if (step === 3) {
      const cur = get();
      const snapshots = cur.snapshots.some((snapshot) => snapshot.id === seedSnapshotA.id)
        ? cur.snapshots
        : [seedSnapshotA, ...cur.snapshots];
      set({
        activeView: 'compare',
        snapshots,
        compareIds: [seedSnapshotA.id, LIVE_SNAPSHOT_ID],
      });
    }
  },

  setAuditModalOpen: (open) => set({ auditModalOpen: open }),

  undo: () => {
    lastMissionHistoryTs = 0;
    const state = get();
    if (state.past.length === 0) return;
    const prev = state.past[state.past.length - 1];
    const currentEntry: HistoryEntry = {
      mission: structuredClone(state.mission),
      zones: structuredClone(state.zones),
    };
    const validIds = new Set(prev.zones.map((z) => z.id));
    const { report, stormStress } = recompute(prev.mission, prev.zones, state.weather);
    set({
      mission: prev.mission,
      zones: prev.zones,
      activeDeck: Math.min(state.activeDeck, prev.mission.hull.decks - 1),
      selectedZoneId:
        state.selectedZoneId && validIds.has(state.selectedZoneId) ? state.selectedZoneId : null,
      highlightedZoneIds: state.highlightedZoneIds.filter((id) => validIds.has(id)),
      report,
      stormStress,
      past: state.past.slice(0, -1),
      future: [currentEntry, ...state.future.slice(0, 49)],
      lastOptimization: null,
      lastRuleFix: null,
    });
  },

  redo: () => {
    lastMissionHistoryTs = 0;
    const state = get();
    if (state.future.length === 0) return;
    const next = state.future[0];
    const currentEntry: HistoryEntry = {
      mission: structuredClone(state.mission),
      zones: structuredClone(state.zones),
    };
    const validIds = new Set(next.zones.map((z) => z.id));
    const { report, stormStress } = recompute(next.mission, next.zones, state.weather);
    set({
      mission: next.mission,
      zones: next.zones,
      activeDeck: Math.min(state.activeDeck, next.mission.hull.decks - 1),
      selectedZoneId:
        state.selectedZoneId && validIds.has(state.selectedZoneId) ? state.selectedZoneId : null,
      highlightedZoneIds: state.highlightedZoneIds.filter((id) => validIds.has(id)),
      report,
      stormStress,
      past: [...state.past, currentEntry],
      future: state.future.slice(1),
      lastRuleFix: null,
    });
  },

  runAutoOptimize: () => {
    lastMissionHistoryTs = 0;
    const state = get();
    const previousZones = structuredClone(state.zones);
    const res = autoOptimizeLayout(state.mission, state.zones, 42, {
      synthesizeMissingRequired: true,
      preferredDeck: state.activeDeck,
    });
    const applied = JSON.stringify(state.zones) !== JSON.stringify(res.zones);
    const { report: finalReport, stormStress } = recompute(
      state.mission,
      res.zones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    const beforeRep = state.activeDrill === 'hull_breach' ? state.report : res.beforeReport;
    const afterRep = finalReport;
    const beforeEgress = egressEndpointFromReport(beforeRep.egress);
    const afterEgress = egressEndpointFromReport(afterRep.egress);
    const beforeViolations = res.beforeReport.criticalCount + res.beforeReport.warningCount;
    const afterViolations = res.afterReport.criticalCount + res.afterReport.warningCount;
    const hasHullCapIssue = afterRep.violations.some(
      (v) =>
        v.severity !== 'PASS' &&
        (v.id === 'nhv-critical' || v.id === 'nhv-warning' || v.id === 'support-bunks')
    );
    const hullCapacityNotice = hasHullCapIssue
      ? `Current hull volume (${afterRep.nhvPerCrewM3} m³/crew) or deck area is tight for ${state.mission.crewSize} crew.`
      : undefined;

    set({
      zones: applied ? res.zones : state.zones,
      activeDeck: Math.min(state.activeDeck, state.mission.hull.decks - 1),
      report: finalReport,
      stormStress,
      highlightedZoneIds: [],
      selectedZoneId: null,
      past: applied ? pushHistory(state) : state.past,
      future: applied ? [] : state.future,
      lastRuleFix: null,
      lastOptimization: {
        applied,
        beforeScore: res.beforeReport.score,
        afterScore: res.afterReport.score,
        beforeCritical: res.beforeReport.criticalCount,
        afterCritical: res.afterReport.criticalCount,
        beforeWarning: res.beforeReport.warningCount,
        afterWarning: res.afterReport.warningCount,
        violationsFixed: Math.max(0, beforeViolations - afterViolations),
        beforeWorstEgressM: beforeRep.egress.worstCaseDistanceM,
        afterWorstEgressM: afterRep.egress.worstCaseDistanceM,
        beforeEgressReachable: beforeEgress.reachable,
        afterEgressReachable: afterEgress.reachable,
        beforeEgressAssessed: Boolean(beforeEgress.assessed),
        afterEgressAssessed: Boolean(afterEgress.assessed),
        elapsedMs: res.elapsedMs,
        iterations: res.iterations,
        addedZonesCount: res.addedZonesCount,
        hullCapacityNotice,
        previousZones,
      },
    });
  },

  expandHullAndOptimize: () => {
    lastMissionHistoryTs = 0;
    const state = get();
    const previousMission = structuredClone(state.mission);
    const previousZones = structuredClone(state.zones);
    const beforeRep = state.report;
    const beforeEgress = egressEndpointFromReport(beforeRep.egress);
    const beforeViolations = beforeRep.criticalCount + beforeRep.warningCount;

    let candidateMission = structuredClone(state.mission);
    const cap = candidateMission.materials?.targetBudgetM;
    const preset = candidateMission.hull.footprintPreset ?? 'legacy_hull';

    for (let step = 0; step < 6; step++) {
      const testOpt = autoOptimizeLayout(candidateMission, state.zones, 42, {
        synthesizeMissingRequired: true,
        preferredDeck: state.activeDeck,
      });
      const stillTight =
        testOpt.afterReport.criticalCount > 0 ||
        testOpt.afterReport.violations.some(
          (v) =>
            v.severity !== 'PASS' &&
            (v.id === 'nhv-critical' || v.id === 'nhv-warning' || v.id === 'support-bunks')
        );
      if (!stillTight) break;

      let nextHull: HullGeometry;
      if (candidateMission.hull.decks < 3) {
        nextHull = mergeHullPatch(candidateMission.hull, {
          decks: candidateMission.hull.decks + 1,
        });
      } else if (
        preset === 'circle' ||
        preset === 'regular_polygon' ||
        (preset === 'legacy_hull' && candidateMission.hull.type === 'surface_dome')
      ) {
        const nextD = Math.min(24, Number((candidateMission.hull.diameter + 1.5).toFixed(2)));
        nextHull = mergeHullPatch(candidateMission.hull, { diameter: nextD, length: nextD });
      } else {
        nextHull = mergeHullPatch(candidateMission.hull, {
          length: Math.min(28, Number((candidateMission.hull.length + 2.0).toFixed(2))),
          diameter: Math.min(18, Number((candidateMission.hull.diameter + 0.8).toFixed(2))),
        });
      }

      const check = validateHullEditInput(nextHull);
      if (!check.valid) break;
      const nextMission = sanitizeMissionConfig({ ...candidateMission, hull: check.hull });
      if (cap !== undefined) {
        const probeRep = evaluateHabitat(nextMission, state.zones);
        if (probeRep.costBreakdown.withinBudget === false) break;
      }
      candidateMission = nextMission;
    }

    const res = autoOptimizeLayout(candidateMission, state.zones, 42, {
      synthesizeMissingRequired: true,
      preferredDeck: state.activeDeck,
    });
    const { report: finalReport, stormStress } = recompute(
      candidateMission,
      res.zones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    const afterEgress = egressEndpointFromReport(finalReport.egress);
    const afterViolations = finalReport.criticalCount + finalReport.warningCount;

    set({
      mission: candidateMission,
      zones: res.zones,
      activeDeck: Math.min(state.activeDeck, candidateMission.hull.decks - 1),
      pendingHullPreview: null,
      hullValidationError: null,
      report: finalReport,
      stormStress,
      highlightedZoneIds: [],
      selectedZoneId: null,
      past: pushHistory(state),
      future: [],
      lastRuleFix: null,
      lastOptimization: {
        beforeScore: beforeRep.score,
        afterScore: finalReport.score,
        beforeCritical: beforeRep.criticalCount,
        afterCritical: finalReport.criticalCount,
        beforeWarning: beforeRep.warningCount,
        afterWarning: finalReport.warningCount,
        violationsFixed: Math.max(0, beforeViolations - afterViolations),
        beforeWorstEgressM: beforeRep.egress.worstCaseDistanceM,
        afterWorstEgressM: finalReport.egress.worstCaseDistanceM,
        beforeEgressReachable: beforeEgress.reachable,
        afterEgressReachable: afterEgress.reachable,
        beforeEgressAssessed: Boolean(beforeEgress.assessed),
        afterEgressAssessed: Boolean(afterEgress.assessed),
        elapsedMs: res.elapsedMs,
        iterations: res.iterations,
        addedZonesCount: res.addedZonesCount,
        previousMission,
        previousZones,
      },
    });
  },

  revertOptimization: () => {
    lastMissionHistoryTs = 0;
    const state = get();
    if (!state.lastOptimization || state.lastOptimization.applied === false) return;
    const restoredMission = state.lastOptimization.previousMission
      ? sanitizeMissionConfig(structuredClone(state.lastOptimization.previousMission))
      : state.mission;
    const restored = structuredClone(state.lastOptimization.previousZones);
    const validIds = new Set(restored.map((z) => z.id));
    const { report, stormStress } = recompute(
      restoredMission,
      restored,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    set({
      mission: restoredMission,
      zones: restored,
      activeDeck: Math.min(state.activeDeck, restoredMission.hull.decks - 1),
      selectedZoneId:
        state.selectedZoneId && validIds.has(state.selectedZoneId) ? state.selectedZoneId : null,
      highlightedZoneIds: state.highlightedZoneIds.filter((id) => validIds.has(id)),
      report,
      stormStress,
      lastOptimization: null,
    });
  },

  dismissOptimization: () => set({ lastOptimization: null }),

  applyRuleFix: (violationId) => {
    const state = get();
    const targetViolation = state.report.violations.find((v) => v.id === violationId);
    if (!targetViolation || targetViolation.severity === 'PASS') return;

    const beforeScore = state.report.score;
    const fix = applyTargetedRuleFix(
      state.mission,
      state.zones,
      violationId,
      state.activeDeck
    );
    const { report, stormStress } = recompute(
      fix.mission,
      fix.zones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    const isAddedMissingZone =
      targetViolation.affectedZoneIds.length === 0 &&
      fix.affectedZoneIds.length > 0 &&
      typeof fix.focusDeck === 'number';
    const nextDeck = isAddedMissingZone
      ? Math.max(0, Math.min(fix.mission.hull.decks - 1, fix.focusDeck!))
      : Math.min(state.activeDeck, fix.mission.hull.decks - 1);

    set({
      mission: fix.mission,
      zones: fix.zones,
      activeDeck: nextDeck,
      selectedZoneId: fix.affectedZoneIds[0] ?? null,
      highlightedZoneIds: fix.affectedZoneIds,
      focusPulseTick: state.focusPulseTick + 1,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
      lastOptimization: null,
      lastRuleFix: {
        ruleId: targetViolation.id,
        ruleCode: targetViolation.ruleCode,
        category: targetViolation.category,
        title: targetViolation.title,
        actionTaken: fix.actionTaken,
        beforeScore,
        afterScore: report.score,
        affectedZoneIds: fix.affectedZoneIds,
        timestamp: Date.now(),
      },
    });
  },

  undoRuleFix: () => {
    const state = get();
    if (!state.lastRuleFix || state.past.length === 0) {
      set({ lastRuleFix: null });
      return;
    }
    state.undo();
  },

  dismissRuleFix: () => set({ lastRuleFix: null }),

  startDrill: (scenario) => {
    const state = get();
    if (scenario === 'none') {
      get().endDrill();
      return;
    }

    if (scenario === 'hull_breach') {
      const sealed = buildBreachSealRect(
        state.mission,
        state.zones,
        state.activeDeck,
        state.selectedZoneId
      );
      const { report, stormStress } = recompute(
        state.mission,
        state.zones,
        state.weather,
        'hull_breach',
        sealed.rect
      );
      set({
        activeView: 'studio',
        activeDrill: 'hull_breach',
        breachedZoneId: sealed.zoneId,
        breachRect: sealed.rect,
        showEgressOverlay: true,
        showHazardOverlay: true,
        lightingMode: 'emergency',
        report,
        stormStress,
        walkRouteTick: state.walkRouteTick + 1,
      });
      return;
    }

    if (scenario === 'eclss_failure') {
      const { report, stormStress } = recompute(
        state.mission,
        state.zones,
        state.weather,
        'eclss_failure',
        null
      );
      set({
        activeView: 'studio',
        activeDrill: 'eclss_failure',
        breachedZoneId: null,
        breachRect: null,
        showAirflowOverlay: true,
        showHazardOverlay: true,
        lightingMode: 'day',
        report,
        stormStress,
      });
      return;
    }

    if (scenario === 'solar_particle_event') {
      const x10 = getStormPreset('extreme_x10');
      const { report, stormStress } = recompute(
        state.mission,
        state.zones,
        x10,
        'solar_particle_event',
        null
      );
      set({
        activeView: 'studio',
        activeDrill: 'solar_particle_event',
        breachedZoneId: null,
        breachRect: null,
        weather: x10,
        showEgressOverlay: true,
        lightingMode: 'emergency',
        report,
        stormStress,
      });
    }
  },

  endDrill: () => {
    const state = get();
    const quietWeather =
      state.activeDrill === 'solar_particle_event' ? getStormPreset('quiet_b') : state.weather;
    const { report, stormStress } = recompute(state.mission, state.zones, quietWeather, 'none', null);
    set({
      activeDrill: 'none',
      breachedZoneId: null,
      breachRect: null,
      weather: quietWeather,
      lightingMode: 'day',
      report,
      stormStress,
      walkRouteTick: state.walkRouteTick + 1,
    });
  },

  setCrewScheduleOpen: (open) =>
    set((s) => ({
      crewScheduleOpen: open,
      crewSchedulePlaying: open ? s.crewSchedulePlaying : false,
    })),

  setCrewScheduleHour: (hour) =>
    set({ crewScheduleHour: ((hour % 24) + 24) % 24 }),

  setCrewSchedulePlaying: (playing) => set({ crewSchedulePlaying: playing }),

  setCustomModalOpen: (open) => set({ customModalOpen: open }),

  createCustomModule: (input, placeNow = true) => {
    const state = get();
    const template: CustomZoneTemplate = {
      id: `ctpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      label: input.label.trim().slice(0, 36) || 'Custom Payload Bay',
      width: Math.max(1.0, Math.min(6.0, snapToGrid(input.width))),
      height: Math.max(1.0, Math.min(5.0, snapToGrid(input.height))),
      noiseEmitDba: Math.round(Math.max(20, Math.min(85, input.noiseEmitDba))),
      illuminanceLux: Math.round(Math.max(25, Math.min(750, input.illuminanceLux))),
      isWaterMassShield: Boolean(input.isWaterMassShield),
      color: input.color || '#6366f1',
    };
    const customTemplates = [...state.customTemplates, template];
    set({ customTemplates, customModalOpen: false });
    if (placeNow) {
      get().addCustomTemplateZone(template.id);
    }
    return template;
  },

  addCustomTemplateZone: (templateId, x, y) => {
    const state = get();
    const tpl = state.customTemplates.find((t) => t.id === templateId);
    if (!tpl) return;
    const pos =
      typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
        ? { x: snapToGrid(x), y: snapToGrid(y) }
        : findOpenPlacement(
            state.mission,
            state.zones,
            state.activeDeck,
            tpl.width,
            tpl.height
          );
    const sameCount =
      state.zones.filter(
        (z) => z.type === 'custom' && z.label.startsWith(tpl.label)
      ).length + 1;
    const rawZone: ZoneNode = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      type: 'custom',
      label: sameCount > 1 ? `${tpl.label} #${sameCount}` : tpl.label,
      deck: state.activeDeck,
      x: pos.x,
      y: pos.y,
      width: tpl.width,
      height: tpl.height,
      zHeight: 2.2,
      rotation: 0,
      customSpec: {
        color: tpl.color,
        noiseEmitDba: tpl.noiseEmitDba,
        illuminanceLux: tpl.illuminanceLux,
        isWaterMassShield: tpl.isWaterMassShield,
        shortLabel: tpl.label.slice(0, 8).toUpperCase(),
      },
    };
    const newZone = clampZoneToHull(rawZone, state.mission.hull);
    const zones = [...state.zones, newZone];
    const { report, stormStress } = recompute(
      state.mission,
      zones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    set({
      zones,
      report,
      stormStress,
      selectedZoneId: newZone.id,
      highlightedZoneIds: [newZone.id],
      mobileDrawer: 'none',
      lastRuleFix: null,
      past: pushHistory(state),
      future: [],
    });
  },

  saveSnapshot: (customName) => {
    const state = get();
    const idx = state.snapshots.length + 1;
    const snap: LayoutSnapshot = {
      id: `snap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: customName?.trim() || `${state.mission.name} — Rev ${idx} (${state.report.score}/100)`,
      timestamp: Date.now(),
      mission: structuredClone(state.mission),
      zones: structuredClone(state.zones),
      report: state.report,
    };
    const snapshots = [...state.snapshots, snap];
    persistSnapshots(snapshots);
    const leftId =
      state.compareIds[0] && state.compareIds[0] !== snap.id
        ? state.compareIds[0]
        : state.snapshots[0]?.id ?? snap.id;
    set({
      snapshots,
      compareIds: [leftId, snap.id],
    });
    return snap;
  },

  deleteSnapshot: (id) => {
    const state = get();
    if (state.snapshots.length <= 1) return;
    const snapshots = state.snapshots.filter((s) => s.id !== id);
    persistSnapshots(snapshots);
    const [l, r] = state.compareIds;
    set({
      snapshots,
      compareIds: [
        l === LIVE_SNAPSHOT_ID || snapshots.some((s) => s.id === l) ? l : snapshots[0].id,
        r === LIVE_SNAPSHOT_ID || snapshots.some((s) => s.id === r) ? r : LIVE_SNAPSHOT_ID,
      ],
    });
  },

  loadSnapshotIntoStudio: (id) => {
    const state = get();
    if (id === LIVE_SNAPSHOT_ID) {
      set({ activeView: 'studio' });
      return;
    }
    const snap = state.snapshots.find((s) => s.id === id);
    if (!snap) return;
    const mission = sanitizeMissionConfig(structuredClone(snap.mission));
    const zones = structuredClone(snap.zones).map((z) => clampZoneToHull(z, mission.hull));
    const { report, stormStress } = recompute(mission, zones, state.weather);
    set({
      mission,
      zones,
      report,
      stormStress,
      activeDeck: 0,
      activeView: 'studio',
      selectedZoneId: null,
      highlightedZoneIds: [],
      lastOptimization: null,
      past: pushHistory(state),
      future: [],
    });
  },

  setComparePair: (leftId, rightId) => set({ compareIds: [leftId, rightId] }),

  fetchLiveWeather: async () => {
    set({ weatherLoading: true });
    try {
      const telemetry = await fetchNoaaSpaceWeather();
      const state = get();
      const stormStress = evaluateStormShelterStress(
        state.mission,
        state.zones,
        state.report,
        telemetry
      );
      const isSevere = telemetry.protonFluxPfu >= 100 || telemetry.xrayClass.startsWith('X');
      set({
        weather: telemetry,
        weatherLoading: false,
        stormStress,
        ...(isSevere ? { lightingMode: 'emergency' as const } : {}),
      });
    } catch {
      set({ weatherLoading: false });
    }
  },

  selectWeatherPreset: (presetId) => {
    const telemetry = getStormPreset(presetId);
    const state = get();
    const stormStress = evaluateStormShelterStress(
      state.mission,
      state.zones,
      state.report,
      telemetry
    );
    const nextLighting: LightingMode =
      presetId === 'extreme_x10' || presetId === 'moderate_m5' ? 'emergency' : 'day';
    set({
      weather: telemetry,
      stormStress,
      lightingMode: nextLighting,
    });
  },

  setRightPanelTab: (tab) => set({ rightPanelTab: tab }),

  refreshAiStatus: async () => {
    try {
      const aiStatus = await fetchAiStatus();
      set({ aiStatus });
    } catch {
      // Keep existing or null AI status cleanly when offline
    }
  },

  applyValidatedAiAction: (validated) => {
    if (!validated.valid || !validated.previewZones || !validated.previewMission) {
      return false;
    }
    const state = get();
    const beforeScore = state.report.score;
    const { report, stormStress } = recompute(
      validated.previewMission,
      validated.previewZones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );

    const affectedZoneIds: string[] = [];
    if ('zoneId' in validated.action && validated.action.zoneId) {
      affectedZoneIds.push(validated.action.zoneId);
    } else if (validated.action.type === 'add_zone') {
      const prevSet = new Set(state.zones.map((z) => z.id));
      const added = validated.previewZones.find((z) => !prevSet.has(z.id));
      if (added) affectedZoneIds.push(added.id);
    }

    const firstAffected = validated.previewZones.find((z) => affectedZoneIds.includes(z.id));
    set({
      mission: validated.previewMission,
      zones: validated.previewZones,
      activeDeck: firstAffected
        ? Math.max(0, Math.min(validated.previewMission.hull.decks - 1, firstAffected.deck))
        : Math.min(state.activeDeck, validated.previewMission.hull.decks - 1),
      selectedZoneId: affectedZoneIds[0] ?? null,
      highlightedZoneIds: affectedZoneIds,
      focusPulseTick: state.focusPulseTick + 1,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
      lastOptimization: null,
      lastRuleFix: {
        ruleId:
          validated.action.type === 'apply_rule_fix'
            ? validated.action.violationId
            : `ai-${validated.action.type}`,
        ruleCode: 'ADAPTION-AI',
        category: 'CREW_SUPPORT',
        title: 'AI Validated Correction',
        actionTaken: validated.actionSummary,
        beforeScore,
        afterScore: report.score,
        affectedZoneIds,
        timestamp: Date.now(),
      },
    });
    return true;
  },

  setAiProposal: (proposal) => set({ aiProposal: proposal }),

  acceptAiProposal: (candidate) => {
    const state = get();
    const proposal = candidate ?? state.aiProposal;
    if (!proposal || (candidate && (candidate.beforeMission !== state.mission || candidate.beforeZones !== state.zones))) {
      return false;
    }

    const beforeSnap = state.saveSnapshot(
      `${state.mission.name} (Before AI Optimize ${state.report.score}/100)`
    );
    const { report, stormStress } = recompute(
      proposal.afterMission,
      proposal.afterZones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );

    set({
      mission: structuredClone(proposal.afterMission),
      zones: structuredClone(proposal.afterZones),
      activeDeck: Math.min(state.activeDeck, proposal.afterMission.hull.decks - 1),
      selectedZoneId: null,
      highlightedZoneIds: proposal.changes.map((c) => c.zoneId),
      compareIds: [beforeSnap.id, LIVE_SNAPSHOT_ID],
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
      aiProposal: null,
      pendingHullPreview: null,
      hullValidationError: null,
      lastOptimization: null,
      lastRuleFix: {
        ruleId: proposal.id,
        ruleCode: 'ADAPTION-AI-OPT',
        category: 'NHV',
        title: proposal.title,
        actionTaken: proposal.strategySummary,
        beforeScore: proposal.beforeReport.score,
        afterScore: report.score,
        affectedZoneIds: proposal.changes.map((c) => c.zoneId),
        timestamp: Date.now(),
      },
    });
    return true;
  },

  rejectAiProposal: () => set({ aiProposal: null }),
}));

// Automatically persist live multi-deck workspace across 2D <-> 3D switches and page reloads
useHabitatStore.subscribe((state, prevState) => {
  if (
    state.activePresetId !== prevState.activePresetId ||
    state.mission !== prevState.mission ||
    state.zones !== prevState.zones ||
    state.activeDeck !== prevState.activeDeck ||
    state.customTemplates !== prevState.customTemplates
  ) {
    persistWorkspace({
      activePresetId: state.activePresetId,
      mission: state.mission,
      zones: state.zones,
      activeDeck: state.activeDeck,
      customTemplates: state.customTemplates,
    });
  }
});
