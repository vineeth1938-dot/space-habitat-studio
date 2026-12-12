import { create } from 'zustand';
import {
  AppliedRuleFixSummary,
  CustomZoneTemplate,
  DrillScenario,
  EgressPoint,
  EvaluationReport,
  HullGeometry,
  LayoutSnapshot,
  LightingMode,
  MissionConfig,
  OptimizationSummary,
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
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';
import { evaluateHabitat } from '../engine/ruleEngine';
import { autoOptimizeLayout } from '../engine/autoOptimize';
import { applyTargetedRuleFix } from '../engine/targetedFix';
import {
  computePointToPointAStar,
  SealedHazardRect,
  snapPointToWalkableFloor,
} from '../engine/egressAStar';
import {
  clampZoneToHull,
  getHullBounds,
  getRectOverlapArea,
  isRectInsideHull,
  resolveDeckAndHullCollisions,
  sanitizeMissionConfig,
  sanitizeZoneNode,
  snapToGrid,
} from '../engine/hullMath';
import {
  evaluateStormShelterStress,
  fetchNoaaSpaceWeather,
  getStormPreset,
} from '../services/noaaSpaceWeather';

export type ActiveView = 'studio' | 'compare' | 'weather';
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

  const fallbackA: EgressPoint =
    deckReachable[0]?.points[0] ??
    snapPointToWalkableFloor(mission.hull, deckZones, wall + 0.9, depth / 2, deckHazards) ?? {
      x: Number((wall + 0.9).toFixed(2)),
      y: Number((depth / 2).toFixed(2)),
    };

  const fallbackB: EgressPoint =
    deckReachable[0]?.points[deckReachable[0].points.length - 1] ??
    snapPointToWalkableFloor(
      mission.hull,
      deckZones,
      width - wall - 1.2,
      depth / 2,
      deckHazards
    ) ?? {
      x: Number((width - wall - 1.2).toFixed(2)),
      y: Number((depth / 2).toFixed(2)),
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

export interface HabitatState {
  activePresetId: string;
  mission: MissionConfig;
  zones: ZoneNode[];
  report: EvaluationReport;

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
  judgeTourStep: 0 | 1 | 2 | 3;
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
  setJudgeTour: (active: boolean, step?: 0 | 1 | 2 | 3) => void;
  runJudgeTourStep: (step: 0 | 1 | 2 | 3) => void;
  setAuditModalOpen: (open: boolean) => void;
  undo: () => void;
  redo: () => void;
  runAutoOptimize: () => void;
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
  acceptAiProposal: () => void;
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

function persistWorkspace(ws: PersistedWorkspaceState) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(ws));
  } catch {
    // Ignore storage quota or private-mode errors cleanly
  }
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
  const deckZones = zones.filter((z) => z.deck === deck);

  for (let y = snapToGrid(wall + 0.25); y <= depth - wall - h; y += 0.25) {
    for (let x = snapToGrid(wall + 0.25); x <= width - wall - w; x += 0.25) {
      const sx = snapToGrid(x);
      const sy = snapToGrid(y);
      if (!isRectInsideHull(sx, sy, w, h, mission.hull)) continue;
      const probe: ZoneNode = {
        id: '__probe__',
        type: 'stowage',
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
  return {
    x: snapToGrid(Math.max(wall + 0.25, (width - w) / 2)),
    y: snapToGrid(Math.max(wall + 0.25, (depth - h) / 2)),
  };
}

export const useHabitatStore = create<HabitatState>((set, get) => ({
  activePresetId: bootPresetId,
  mission: bootMission,
  zones: bootZones,
  report: bootReport,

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
    const { report, stormStress } = recompute(mission, state.zones, state.weather);
    set({
      mission,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
  },

  updateHull: (partial) => {
    const state = get();
    const nextHullRaw: HullGeometry = { ...state.mission.hull, ...partial };
    if (nextHullRaw.type === 'surface_dome') {
      nextHullRaw.length = nextHullRaw.diameter;
    } else if (state.mission.hull.type === 'surface_dome' && partial.type && !partial.length) {
      nextHullRaw.length = Math.max(12.0, nextHullRaw.diameter * 1.8);
    }
    const mission = sanitizeMissionConfig({ ...state.mission, hull: nextHullRaw });
    const clampedZones = state.zones.map((z) => clampZoneToHull(z, mission.hull));
    const decksReduced = mission.hull.decks < state.mission.hull.decks;
    const shrankBounds =
      mission.hull.diameter < state.mission.hull.diameter ||
      mission.hull.length < state.mission.hull.length ||
      mission.hull.type !== state.mission.hull.type;
    const nextZones =
      decksReduced || shrankBounds
        ? resolveDeckAndHullCollisions(mission, clampedZones)
        : clampedZones;
    const activeDeck = Math.min(state.activeDeck, mission.hull.decks - 1);
    const { report, stormStress } = recompute(mission, nextZones, state.weather);
    set({
      mission,
      zones: nextZones,
      activeDeck,
      report,
      stormStress,
      past: pushHistory(state),
      future: [],
    });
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
      z.id === id ? clampZoneToHull({ ...z, x: sx, y: sy }, state.mission.hull) : z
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
      const cat = ZONE_CATALOG[z.type] ?? ZONE_CATALOG.stowage;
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
        state.mission.hull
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
      state.mission.hull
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

    const candidateDirect = clampZoneToHull({ ...target, deck: safeDeck }, state.mission.hull);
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
            state.mission.hull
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
    const { report, stormStress } = recompute(state.mission, zones, state.weather);
    set({
      zones,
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
    const { report, stormStress } = recompute(state.mission, [], state.weather);
    set({
      zones: [],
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
    set({ judgeTourActive: active, judgeTourStep: step });
    if (active) {
      get().runJudgeTourStep(step);
    }
  },

  runJudgeTourStep: (step) => {
    const state = get();
    if (step === 0) {
      state.loadPreset('cramped-faulty-baseline');
      const fresh = get();
      const firstCrit = fresh.report.violations.find((v) => v.severity === 'CRITICAL');
      set({
        activeView: 'studio',
        judgeTourStep: 0,
        lightingMode: 'day',
        showHazardOverlay: true,
        showEgressOverlay: true,
        showAirflowOverlay: true,
        highlightedZoneIds: firstCrit?.affectedZoneIds ?? [],
        selectedZoneId: firstCrit?.affectedZoneIds[0] ?? null,
      });
    } else if (step === 1) {
      set({ activeView: 'studio', judgeTourStep: 1 });
      get().runAutoOptimize();
    } else if (step === 2) {
      get().selectWeatherPreset('extreme_x10');
      set({ activeView: 'weather', judgeTourStep: 2 });
    } else if (step === 3) {
      const cur = get();
      const baseId = cur.snapshots[0]?.id ?? seedSnapshotA.id;
      set({
        activeView: 'compare',
        judgeTourStep: 3,
        compareIds: [baseId, LIVE_SNAPSHOT_ID],
      });
    }
  },

  setAuditModalOpen: (open) => set({ auditModalOpen: open }),

  undo: () => {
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
    const state = get();
    if (state.zones.length === 0) return;
    const previousZones = structuredClone(state.zones);
    const res = autoOptimizeLayout(state.mission, state.zones, 42);
    const { report: finalReport, stormStress } = recompute(
      state.mission,
      res.zones,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    const beforeViolations = res.beforeReport.criticalCount + res.beforeReport.warningCount;
    const afterViolations = res.afterReport.criticalCount + res.afterReport.warningCount;
    set({
      zones: res.zones,
      activeDeck: Math.min(state.activeDeck, state.mission.hull.decks - 1),
      report: finalReport,
      stormStress,
      highlightedZoneIds: [],
      selectedZoneId: null,
      past: pushHistory(state),
      future: [],
      lastRuleFix: null,
      lastOptimization: {
        beforeScore: res.beforeReport.score,
        afterScore: res.afterReport.score,
        beforeCritical: res.beforeReport.criticalCount,
        afterCritical: res.afterReport.criticalCount,
        beforeWarning: res.beforeReport.warningCount,
        afterWarning: res.afterReport.warningCount,
        violationsFixed: Math.max(0, beforeViolations - afterViolations),
        beforeWorstEgressM: res.beforeReport.egress.worstCaseDistanceM,
        afterWorstEgressM: res.afterReport.egress.worstCaseDistanceM,
        elapsedMs: res.elapsedMs,
        iterations: res.iterations,
        previousZones,
      },
    });
  },

  revertOptimization: () => {
    const state = get();
    if (!state.lastOptimization) return;
    const restored = structuredClone(state.lastOptimization.previousZones);
    const validIds = new Set(restored.map((z) => z.id));
    const { report, stormStress } = recompute(
      state.mission,
      restored,
      state.weather,
      state.activeDrill,
      state.breachRect
    );
    set({
      zones: restored,
      activeDeck: Math.min(state.activeDeck, state.mission.hull.decks - 1),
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
    const aiStatus = await fetchAiStatus();
    set({ aiStatus });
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

  acceptAiProposal: () => {
    const state = get();
    const proposal = state.aiProposal;
    if (!proposal) return;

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
      lastRuleFix: {
        ruleId: proposal.id,
        ruleCode: 'ADAPTION-AI-OPT',
        category: 'NHV',
        title: proposal.title,
        actionTaken: `${proposal.changes.length} layout adjustment(s): ${proposal.beforeReport.score} → ${report.score}/100`,
        beforeScore: proposal.beforeReport.score,
        afterScore: report.score,
        affectedZoneIds: proposal.changes.map((c) => c.zoneId),
        timestamp: Date.now(),
      },
    });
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
