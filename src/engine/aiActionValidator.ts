import { z } from 'zod';
import {
  AddableZoneType,
  AiActionDecisionSummary,
  AiFinding,
  AiHardConstraintCheck,
  AiProposalCandidate,
  AiProposedAction,
  AiUsageTelemetry,
  AiZoneChange,
  NaturalLanguageHabitatSpec,
  ValidatedAiAction,
} from '../types/ai';
import {
  EvaluationReport,
  LayoutSnapshot,
  MissionConfig,
  ResourceAdequacyStatus,
  RuleViolation,
  ZoneNode,
  ZoneType,
} from '../types/habitat';
import { ENGINEERING_REFERENCES_BY_ID, NON_CERTIFICATION_NOTICE } from '../data/engineeringReferences';
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';
import {
  clampZoneToHull,
  getHullBounds,
  getRectOverlapArea,
  getResolvedFootprint,
  isRectInsideHull,
  sanitizeMissionConfig,
  snapToGrid,
} from './hullMath';
import { GEOMETRY_LIMITS } from './polygonGeometry';
import { evaluateHabitat } from './ruleEngine';
import { applyTargetedRuleFix } from './targetedFix';
import { autoOptimizeLayout } from './autoOptimize';
import { createOpenLoopBaselineResources } from './resourcesEngine';

export const NON_CERTIFICATION_DISCLAIMER =
  `${NON_CERTIFICATION_NOTICE} Scores and AI recommendations are modeled design heuristics informed by NASA-STD-3001 & HIDH references—not formal spaceflight certification.`;

const ADDABLE_ZONE_TYPES: [AddableZoneType, ...AddableZoneType[]] = [
  'crew_quarters',
  'galley',
  'hygiene',
  'exercise',
  'eclss',
  'medical',
  'work',
  'airlock',
  'storm_shelter',
  'storage',
];

export const AiProposedActionSchema: z.ZodType<AiProposedAction> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('move_zone'),
    zoneId: z.string().min(1).max(80),
    x: z.number().finite().min(0).max(GEOMETRY_LIMITS.maxSpanM),
    y: z.number().finite().min(0).max(GEOMETRY_LIMITS.maxSpanM),
    deck: z.number().int().min(0).max(GEOMETRY_LIMITS.maxDecks - 1).optional(),
    reason: z.string().min(1).max(320),
  }),
  z.object({
    type: z.literal('resize_zone'),
    zoneId: z.string().min(1).max(80),
    width: z.number().finite().min(0.75).max(16),
    height: z.number().finite().min(0.75).max(16),
    reason: z.string().min(1).max(320),
  }),
  z.object({
    type: z.literal('move_zone_deck'),
    zoneId: z.string().min(1).max(80),
    targetDeck: z.number().int().min(0).max(GEOMETRY_LIMITS.maxDecks - 1),
    x: z.number().finite().min(0).max(GEOMETRY_LIMITS.maxSpanM).optional(),
    y: z.number().finite().min(0).max(GEOMETRY_LIMITS.maxSpanM).optional(),
    reason: z.string().min(1).max(320),
  }),
  z.object({
    type: z.literal('rotate_zone'),
    zoneId: z.string().min(1).max(80),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    reason: z.string().min(1).max(320),
  }),
  z.object({
    type: z.literal('add_zone'),
    zoneType: z.preprocess((type) => type === 'stowage' ? 'storage' : type, z.enum(ADDABLE_ZONE_TYPES)),
    deck: z.number().int().min(0).max(GEOMETRY_LIMITS.maxDecks - 1).optional(),
    x: z.number().finite().min(0).max(GEOMETRY_LIMITS.maxSpanM).optional(),
    y: z.number().finite().min(0).max(GEOMETRY_LIMITS.maxSpanM).optional(),
    reason: z.string().min(1).max(320),
  }),
  z.object({
    type: z.literal('apply_rule_fix'),
    violationId: z.string().min(1).max(80),
    reason: z.string().min(1).max(320),
  }),
]);

function resourceSeverityRank(status: ResourceAdequacyStatus): number {
  switch (status) {
    case 'critical_shortfall':
      return 3;
    case 'incomplete':
      return 2;
    case 'deficit':
      return 1;
    case 'adequate':
    case 'not_assessed':
    default:
      return 0;
  }
}

export function verifyAiHardConstraints(
  beforeMission: MissionConfig,
  beforeZones: ZoneNode[],
  afterMission: MissionConfig,
  afterZones: ZoneNode[],
  beforeReport: EvaluationReport,
  afterReport: EvaluationReport,
  requireZeroPreexistingOverlaps = false
): {
  passed: boolean;
  checks: AiHardConstraintCheck[];
  failureReasons: string[];
} {
  const checks: AiHardConstraintCheck[] = [];
  const failureReasons: string[] = [];

  // 1. Fixed mission requirements & outer hull invariance
  const missionPreserved =
    beforeMission.crewSize === afterMission.crewSize &&
    beforeMission.durationDays === afterMission.durationDays &&
    beforeMission.gravity === afterMission.gravity &&
    JSON.stringify(beforeMission.hull) === JSON.stringify(afterMission.hull) &&
    JSON.stringify(beforeMission.resources ?? null) === JSON.stringify(afterMission.resources ?? null) &&
    JSON.stringify(beforeMission.materials ?? null) === JSON.stringify(afterMission.materials ?? null);
  checks.push({
    name: 'Fixed Mission & Hull Invariance',
    passed: missionPreserved,
    detail: missionPreserved
      ? 'Crew size, mission duration, gravity, inventories/resources, materials, and outer hull remained unmodified.'
      : 'Rejected attempt to alter fixed mission requirements, inventories, materials, or outer hull.',
  });
  if (!missionPreserved) {
    failureReasons.push('Optimization cannot modify fixed crew size, duration, resources, materials, or hull boundary.');
  }

  // 2. Valid hull geometry & full-footprint containment (all zones inside usable polygon & valid decks)
  const oobZones = afterZones.filter(
    (z) =>
      z.deck < 0 ||
      z.deck >= afterMission.hull.decks ||
      !isRectInsideHull(z.x, z.y, z.width, z.height, afterMission.hull)
  );
  const geomOk = afterReport.geometryValid && oobZones.length === 0;
  checks.push({
    name: 'Valid Hull & Full Containment',
    passed: geomOk,
    detail: geomOk
      ? 'All modules lie completely within valid usable polygon boundaries and active decks.'
      : `${oobZones.length} module(s) breach hull perimeter, concave notch, internal hole, or deck bounds.`,
  });
  if (!geomOk) {
    failureReasons.push(
      oobZones.length > 0
        ? `Module(s) ${oobZones.map((z) => z.label).join(', ')} fall outside usable hull or cross excluded space.`
        : 'Hull footprint geometry is invalid.'
    );
  }

  // 3. Collision integrity (never introduce new overlaps; full proposals must have 0 overlaps)
  const beforeOverlapSet = new Set<string>();
  for (let i = 0; i < beforeZones.length; i++) {
    for (let j = i + 1; j < beforeZones.length; j++) {
      if (getRectOverlapArea(beforeZones[i], beforeZones[j]) > 0.02) {
        const key = [beforeZones[i].id, beforeZones[j].id].sort().join('::');
        beforeOverlapSet.add(key);
      }
    }
  }
  const newOverlaps: string[] = [];
  let afterOverlapCount = 0;
  for (let i = 0; i < afterZones.length; i++) {
    for (let j = i + 1; j < afterZones.length; j++) {
      if (getRectOverlapArea(afterZones[i], afterZones[j]) > 0.02) {
        afterOverlapCount++;
        const key = [afterZones[i].id, afterZones[j].id].sort().join('::');
        if (!beforeOverlapSet.has(key)) {
          newOverlaps.push(`${afterZones[i].label} ↔ ${afterZones[j].label}`);
        }
      }
    }
  }
  const noOverlapsOk = requireZeroPreexistingOverlaps
    ? afterOverlapCount === 0
    : newOverlaps.length === 0;
  checks.push({
    name: 'Collision-Free Placement',
    passed: noOverlapsOk,
    detail: noOverlapsOk
      ? 'Zero prohibited same-deck module overlaps introduced.'
      : `Overlap violation: ${newOverlaps[0] ?? `${afterOverlapCount} colliding pair(s)`}.`,
  });
  if (!noOverlapsOk) {
    failureReasons.push('Candidate introduces or fails to clear prohibited module overlaps.');
  }

  // 4. Emergency egress preservation
  const hasAirlockAfter = afterZones.some((z) => z.type === 'airlock');
  const hadAirlockBefore = beforeZones.some((z) => z.type === 'airlock');
  const egressBroken =
    (beforeReport.egress.overallReachable && !afterReport.egress.overallReachable) ||
    (hadAirlockBefore && !hasAirlockAfter) ||
    (beforeReport.egress.shelterReachable && !afterReport.egress.shelterReachable);
  checks.push({
    name: 'Emergency Egress Reachability',
    passed: !egressBroken,
    detail: !egressBroken
      ? 'Emergency Airlock & Storm Shelter A* reachability preserved.'
      : 'Action would block or sever emergency egress reachability.',
  });
  if (egressBroken) {
    failureReasons.push('Candidate breaks reachable emergency egress to an Airlock or Storm Shelter.');
  }

  // 5. Locked-room preservation
  const lockedPreserved = beforeZones
    .filter((z) => z.locked)
    .every((bz) => {
      const az = afterZones.find((z) => z.id === bz.id);
      return (
        Boolean(az) &&
        az!.deck === bz.deck &&
        Math.abs(az!.x - bz.x) < 1e-3 &&
        Math.abs(az!.y - bz.y) < 1e-3 &&
        Math.abs(az!.width - bz.width) < 1e-3 &&
        Math.abs(az!.height - bz.height) < 1e-3 &&
        az!.rotation === bz.rotation
      );
    });
  checks.push({
    name: 'Locked Rooms Preserved',
    passed: lockedPreserved,
    detail: lockedPreserved
      ? 'All locked modules remained pinned at their exact coordinates and dimensions.'
      : 'Locked module was altered or removed.',
  });
  if (!lockedPreserved) {
    failureReasons.push('Locked modules cannot be moved, resized, rotated, or deleted.');
  }

  // 6. Resource / ECLSS capacity non-regression
  let resourceOk = true;
  if (beforeReport.resources.assessed) {
    const rankBefore = resourceSeverityRank(beforeReport.resources.status);
    const rankAfter = resourceSeverityRank(afterReport.resources.status);
    const durationDropped =
      afterReport.resources.modeledSupportedDays + 1e-4 <
      beforeReport.resources.modeledSupportedDays;
    const lostEclssBay =
      beforeZones.some((z) => z.type === 'eclss') &&
      !afterZones.some((z) => z.type === 'eclss') &&
      Boolean(beforeMission.resources?.co2RemovalCapacityKgPerDay);
    if (rankAfter > rankBefore || durationDropped || lostEclssBay) {
      resourceOk = false;
    }
  }
  checks.push({
    name: 'Resource & Life-Support Integrity',
    passed: resourceOk,
    detail: !beforeReport.resources.assessed
      ? 'Explicit resources not assessed; no resource degradation introduced.'
      : resourceOk
        ? `Supported endurance (${afterReport.resources.modeledSupportedDays} d) and subsystem capacities maintained.`
        : 'Candidate worsens life-support resource adequacy or removes required ECLSS bay.',
  });
  if (!resourceOk) {
    failureReasons.push('Candidate introduces or worsens critical resource/ECLSS failures.');
  }

  return {
    passed: failureReasons.length === 0,
    checks,
    failureReasons,
  };
}

function findCollisionFreeSlotOnDeck(
  mission: MissionConfig,
  existingZones: ZoneNode[],
  deck: number,
  width: number,
  height: number,
  preferX?: number,
  preferY?: number,
  excludeId?: string
): { x: number; y: number } | null {
  const { hull } = mission;
  const bounds = getHullBounds(hull);
  const preset = hull.footprintPreset ?? 'legacy_hull';
  const uBounds = getResolvedFootprint(hull).usableBounds;
  const startX = preset === 'legacy_hull' ? snapToGrid(bounds.wall + 0.25) : snapToGrid(uBounds.minX);
  const endX = preset === 'legacy_hull' ? bounds.width - bounds.wall - width : uBounds.maxX - width;
  const startY = preset === 'legacy_hull' ? snapToGrid(bounds.wall + 0.25) : snapToGrid(uBounds.minY);
  const endY = preset === 'legacy_hull' ? bounds.depth - bounds.wall - height : uBounds.maxY - height;
  const stepX = uBounds.width > 22 ? 0.5 : 0.25;
  const stepY = uBounds.depth > 16 ? 0.5 : 0.25;
  const peers = existingZones.filter((z) => z.deck === deck && z.id !== excludeId);
  let best: { x: number; y: number } | null = null;
  let bestDist = Infinity;

  for (let py = startY; py <= endY + 0.01; py += stepY) {
    for (let px = startX; px <= endX + 0.01; px += stepX) {
      const sx = snapToGrid(px);
      const sy = snapToGrid(py);
      if (!isRectInsideHull(sx, sy, width, height, hull)) continue;
      const probe: ZoneNode = {
        id: '__slot__',
        type: 'storage',
        label: '',
        deck,
        x: sx,
        y: sy,
        width,
        height,
        zHeight: 2.2,
        rotation: 0,
      };
      if (peers.some((p) => getRectOverlapArea(probe, p) > 0.02)) continue;
      const d =
        typeof preferX === 'number' && typeof preferY === 'number'
          ? Math.hypot(sx - preferX, sy - preferY)
          : sy + sx * 0.05;
      if (d < bestDist) {
        bestDist = d;
        best = { x: sx, y: sy };
      }
    }
  }
  return best;
}

/**
 * Treats every AI-proposed layout mutation as UNTRUSTED until validated against:
 * 1) Strict Zod schema & finite numeric bounds
 * 2) Target zone existence, lock state & deck range
 * 3) Minimum module catalog dimensions & pressure-hull interior containment
 * 4) Zero physical overlaps with peer modules on the same deck
 * 5) Deterministic NASA-STD-3001 score & violation recalculation
 */
export function validateAndSimulateAiAction(
  rawMission: MissionConfig,
  rawZones: ZoneNode[],
  untrustedAction: unknown,
  activeDeck = 0
): ValidatedAiAction {
  const mission = sanitizeMissionConfig(rawMission);
  const zones = structuredClone(rawZones);
  const beforeReport = evaluateHabitat(mission, zones);

  const parsed = AiProposedActionSchema.safeParse(untrustedAction);
  if (!parsed.success) {
    const fallbackAction: AiProposedAction = {
      type: 'apply_rule_fix',
      violationId: 'invalid',
      reason: 'Malformed AI action payload',
    };
    return {
      action: fallbackAction,
      valid: false,
      rejectionReason: `Schema validation failed: ${parsed.error.issues[0]?.message ?? 'invalid structure'}`,
      beforeScore: beforeReport.score,
      afterScore: beforeReport.score,
      scoreDelta: 0,
      resolvedViolationCount: 0,
      actionSummary: 'Rejected malformed AI action',
    };
  }

  const action = parsed.data;
  const reject = (rejectionReason: string, summary = 'Rejected invalid AI action'): ValidatedAiAction => ({
    action,
    valid: false,
    rejectionReason,
    beforeScore: beforeReport.score,
    afterScore: beforeReport.score,
    scoreDelta: 0,
    resolvedViolationCount: 0,
    actionSummary: summary,
  });

  let nextMission = mission;
  let nextZones: ZoneNode[] = zones;
  let actionSummary = '';

  if (action.type === 'apply_rule_fix') {
    const target = beforeReport.violations.find((v) => v.id === action.violationId);
    if (!target || target.severity === 'PASS') {
      return reject(`Violation '${action.violationId}' is not active or already compliant.`);
    }
    const fixed = applyTargetedRuleFix(mission, zones, action.violationId, activeDeck, {
      allowHullResize: false,
    });
    nextMission = fixed.mission;
    nextZones = fixed.zones;
    actionSummary = fixed.actionTaken;
  } else if (action.type === 'add_zone') {
    const targetDeck = typeof action.deck === 'number' ? action.deck : activeDeck;
    if (targetDeck < 0 || targetDeck >= mission.hull.decks) {
      return reject(`Requested deck index ${targetDeck} is outside [0, ${mission.hull.decks - 1}].`);
    }
    const cat = ZONE_CATALOG[action.zoneType];
    const reqX = typeof action.x === 'number' ? snapToGrid(action.x) : undefined;
    const reqY = typeof action.y === 'number' ? snapToGrid(action.y) : undefined;

    let placedX = reqX;
    let placedY = reqY;

    if (typeof reqX === 'number' && typeof reqY === 'number') {
      if (!isRectInsideHull(reqX, reqY, cat.defaultWidth, cat.defaultHeight, mission.hull)) {
        return reject(
          `Requested coordinates (${reqX}m, ${reqY}m) place ${cat.label} outside hull boundary.`
        );
      }
      const probe: ZoneNode = {
        id: '__new__',
        type: action.zoneType,
        label: cat.label,
        deck: targetDeck,
        x: reqX,
        y: reqY,
        width: cat.defaultWidth,
        height: cat.defaultHeight,
        zHeight: cat.defaultZHeight,
        rotation: 0,
      };
      const overlaps = zones.some((z) => getRectOverlapArea(probe, z) > 0.02);
      if (overlaps) {
        return reject(
          `Requested placement (${reqX}m, ${reqY}m) on Deck ${targetDeck + 1} overlaps an existing module.`
        );
      }
    } else {
      const slot = findCollisionFreeSlotOnDeck(
        mission,
        zones,
        targetDeck,
        cat.defaultWidth,
        cat.defaultHeight
      );
      if (!slot) {
        return reject(`No collision-free slot available on Deck ${targetDeck + 1} for ${cat.label}.`);
      }
      placedX = slot.x;
      placedY = slot.y;
    }

    const sameCount = zones.filter((z) => z.type === action.zoneType).length + 1;
    const newZone: ZoneNode = {
      id: `${action.zoneType}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      type: action.zoneType,
      label: sameCount > 1 ? `${cat.label} #${sameCount}` : cat.label,
      deck: targetDeck,
      x: placedX!,
      y: placedY!,
      width: cat.defaultWidth,
      height: cat.defaultHeight,
      zHeight: cat.defaultZHeight,
      rotation: 0,
    };
    nextZones = [...zones, newZone];
    actionSummary = `Add ${newZone.label} on Deck ${targetDeck + 1} at (${newZone.x.toFixed(2)}m, ${newZone.y.toFixed(2)}m)`;
  } else {
    const existing = zones.find((z) => z.id === action.zoneId);
    if (!existing) {
      return reject(`Unknown zoneId '${action.zoneId}'.`);
    }
    if (existing.locked) {
      return reject(`Zone '${existing.label}' is locked by the designer and cannot be modified.`);
    }

    let candidate: ZoneNode = { ...existing };

    if (action.type === 'move_zone') {
      const targetDeck = typeof action.deck === 'number' ? action.deck : existing.deck;
      if (targetDeck < 0 || targetDeck >= mission.hull.decks) {
        return reject(`Target deck ${targetDeck} is outside [0, ${mission.hull.decks - 1}].`);
      }
      candidate = {
        ...existing,
        deck: targetDeck,
        x: snapToGrid(action.x),
        y: snapToGrid(action.y),
      };
      if (!isRectInsideHull(candidate.x, candidate.y, candidate.width, candidate.height, mission.hull)) {
        return reject(
          `Target coordinates (${candidate.x.toFixed(2)}m, ${candidate.y.toFixed(2)}m) fall outside the pressure hull.`
        );
      }
      actionSummary = `Move ${existing.label} to Deck ${targetDeck + 1} (${candidate.x.toFixed(2)}m, ${candidate.y.toFixed(2)}m)`;
    } else if (action.type === 'resize_zone') {
      const cat = getZoneEffectiveCatalog(existing);
      const nextW = snapToGrid(action.width);
      const nextH = snapToGrid(action.height);
      if (nextW < cat.minWidth || nextH < cat.minHeight) {
        return reject(
          `Requested size ${nextW.toFixed(2)}×${nextH.toFixed(2)}m is below ${cat.label} minimum ${cat.minWidth}×${cat.minHeight}m.`
        );
      }
      candidate = { ...existing, width: nextW, height: nextH };
      if (!isRectInsideHull(candidate.x, candidate.y, candidate.width, candidate.height, mission.hull)) {
        return reject(
          `Resized footprint ${nextW.toFixed(2)}×${nextH.toFixed(2)}m at (${candidate.x}m, ${candidate.y}m) extends outside the hull.`
        );
      }
      actionSummary = `Resize ${existing.label} to ${nextW.toFixed(2)}×${nextH.toFixed(2)}m`;
    } else if (action.type === 'move_zone_deck') {
      if (action.targetDeck < 0 || action.targetDeck >= mission.hull.decks) {
        return reject(`Target deck ${action.targetDeck} is outside [0, ${mission.hull.decks - 1}].`);
      }
      const prefX = typeof action.x === 'number' ? snapToGrid(action.x) : existing.x;
      const prefY = typeof action.y === 'number' ? snapToGrid(action.y) : existing.y;
      const directFits =
        isRectInsideHull(prefX, prefY, existing.width, existing.height, mission.hull) &&
        zones
          .filter((z) => z.id !== existing.id && z.deck === action.targetDeck)
          .every((p) => getRectOverlapArea({ ...existing, deck: action.targetDeck, x: prefX, y: prefY }, p) <= 0.02);

      if (directFits) {
        candidate = { ...existing, deck: action.targetDeck, x: prefX, y: prefY };
      } else if (typeof action.x === 'number' || typeof action.y === 'number') {
        return reject(
          `Direct move of ${existing.label} to Deck ${action.targetDeck + 1} (${prefX}m, ${prefY}m) collides or exits hull.`
        );
      } else {
        const slot = findCollisionFreeSlotOnDeck(
          mission,
          zones,
          action.targetDeck,
          existing.width,
          existing.height,
          existing.x,
          existing.y,
          existing.id
        );
        if (!slot) {
          return reject(`No open slot on Deck ${action.targetDeck + 1} for ${existing.label}.`);
        }
        candidate = { ...existing, deck: action.targetDeck, x: slot.x, y: slot.y };
      }
      actionSummary = `Relocate ${existing.label} to Deck ${candidate.deck + 1} (${candidate.x.toFixed(2)}m, ${candidate.y.toFixed(2)}m)`;
    } else if (action.type === 'rotate_zone') {
      const swap = (Math.abs(action.rotation - existing.rotation) / 90) % 2 === 1;
      candidate = {
        ...existing,
        width: swap ? existing.height : existing.width,
        height: swap ? existing.width : existing.height,
        rotation: action.rotation,
      };
      if (!isRectInsideHull(candidate.x, candidate.y, candidate.width, candidate.height, mission.hull)) {
        return reject(
          `Rotating ${existing.label} to ${action.rotation}° extends outside the pressure hull.`
        );
      }
      actionSummary = `Rotate ${existing.label} to ${action.rotation}°`;
    }

    const overlapsPeer = zones.some(
      (other) => other.id !== existing.id && getRectOverlapArea(candidate, other) > 0.02
    );
    if (overlapsPeer) {
      return reject(
        `Action on '${existing.label}' creates a physical overlap with an adjacent module on Deck ${candidate.deck + 1}.`
      );
    }
    nextZones = zones.map((z) => (z.id === existing.id ? candidate : z));
  }

  const afterReport = evaluateHabitat(nextMission, nextZones);
  const hardCheck = verifyAiHardConstraints(
    mission,
    zones,
    nextMission,
    nextZones,
    beforeReport,
    afterReport
  );
  if (!hardCheck.passed) {
    return reject(
      `Hard constraint check rejected action (${hardCheck.failureReasons.join(' ')})`,
      actionSummary || 'Rejected by hard constraint verification'
    );
  }

  const beforeIssues = beforeReport.criticalCount + beforeReport.warningCount;
  const afterIssues = afterReport.criticalCount + afterReport.warningCount;

  return {
    action,
    valid: true,
    beforeScore: beforeReport.score,
    afterScore: afterReport.score,
    scoreDelta: afterReport.score - beforeReport.score,
    resolvedViolationCount: Math.max(0, beforeIssues - afterIssues),
    actionSummary,
    previewZones: nextZones,
    previewMission: nextMission,
  };
}

export function validateActionBatch(
  mission: MissionConfig,
  zones: ZoneNode[],
  rawActions: unknown[],
  activeDeck = 0
): {
  validatedActions: ValidatedAiAction[];
  rejectedActions: ValidatedAiAction[];
  finalMission: MissionConfig;
  finalZones: ZoneNode[];
} {
  let curMission = sanitizeMissionConfig(mission);
  let curZones = structuredClone(zones);
  const validatedActions: ValidatedAiAction[] = [];
  const rejectedActions: ValidatedAiAction[] = [];

  for (const raw of rawActions.slice(0, 8)) {
    const res = validateAndSimulateAiAction(curMission, curZones, raw, activeDeck);
    if (res.valid && res.previewZones && res.previewMission) {
      validatedActions.push(res);
      curMission = res.previewMission;
      curZones = res.previewZones;
    } else {
      rejectedActions.push(res);
    }
  }

  return { validatedActions, rejectedActions, finalMission: curMission, finalZones: curZones };
}

export function computeZoneChangesDiff(
  beforeZones: ZoneNode[],
  afterZones: ZoneNode[],
  reasonsByZoneId: Map<string, string> = new Map()
): AiZoneChange[] {
  const beforeMap = new Map(beforeZones.map((z) => [z.id, z]));
  const changes: AiZoneChange[] = [];

  for (const az of afterZones) {
    const bz = beforeMap.get(az.id);
    if (!bz) {
      changes.push({
        zoneId: az.id,
        label: az.label,
        changeType: 'added',
        after: {
          deck: az.deck,
          x: az.x,
          y: az.y,
          width: az.width,
          height: az.height,
          rotation: az.rotation,
        },
        reason: reasonsByZoneId.get(az.id) ?? `Added required module on Deck ${az.deck + 1}.`,
      });
      continue;
    }

    const movedXY = Math.abs(az.x - bz.x) > 0.05 || Math.abs(az.y - bz.y) > 0.05;
    const deckChanged = az.deck !== bz.deck;
    const resized = Math.abs(az.width - bz.width) > 0.05 || Math.abs(az.height - bz.height) > 0.05;
    const rotated = az.rotation !== bz.rotation;

    if (!movedXY && !deckChanged && !resized && !rotated) continue;

    const changeType: AiZoneChange['changeType'] = deckChanged
      ? 'deck_changed'
      : resized
        ? 'resized'
        : rotated
          ? 'rotated'
          : 'moved';

    const autoReason = deckChanged
      ? `Relocated from Deck ${bz.deck + 1} to Deck ${az.deck + 1} for noise/bio/deck balance.`
      : rotated
        ? `Aligned from ${bz.rotation}° to ${az.rotation}° for 0g local-vertical orientation.`
        : `Shifted ${Math.hypot(az.x - bz.x, az.y - bz.y).toFixed(1)}m on Deck ${az.deck + 1} to clear corridor / buffer hazards.`;

    changes.push({
      zoneId: az.id,
      label: az.label,
      changeType,
      before: {
        deck: bz.deck,
        x: bz.x,
        y: bz.y,
        width: bz.width,
        height: bz.height,
        rotation: bz.rotation,
      },
      after: {
        deck: az.deck,
        x: az.x,
        y: az.y,
        width: az.width,
        height: az.height,
        rotation: az.rotation,
      },
      reason: reasonsByZoneId.get(az.id) ?? autoReason,
    });
  }

  return changes;
}

/**
 * Generates baseline deterministic Findings from the rule engine + measurable human-factors
 * engineering assumptions (never fabricated AI guesses).
 */
export function generateDeterministicSafetyFindings(
  rawMission: MissionConfig,
  zones: ZoneNode[],
  report: EvaluationReport,
  activeDeck = 0
): AiFinding[] {
  const mission = sanitizeMissionConfig(rawMission);
  const findings: AiFinding[] = [];
  const { deckHeight } = getHullBounds(mission.hull);

  // 1. Verified violations mapped directly to structured safety findings + validated fixes
  for (const v of report.violations) {
    if (v.severity === 'PASS') continue;
    const sev =
      v.severity === 'CRITICAL'
        ? 'critical'
        : v.category === 'ACOUSTIC' || v.category === 'CONTAMINATION' || v.category === 'EGRESS'
          ? 'high'
          : 'medium';

    const fixAction: AiProposedAction = {
      type: 'apply_rule_fix',
      violationId: v.id,
      reason: v.recommendation,
    };
    const validated = validateAndSimulateAiAction(mission, zones, fixAction, activeDeck);

    findings.push({
      id: `verified-${v.id}`,
      title: v.title,
      description: v.detail,
      severity: sev,
      provenance: 'verified_rule',
      affectedZoneIds: v.affectedZoneIds,
      recommendedSolution: v.recommendation,
      expectedImprovement:
        validated.valid && validated.scoreDelta > 0
          ? `Readiness ${validated.beforeScore} → ${validated.afterScore} (+${validated.scoreDelta} pts)`
          : `Resolves ${v.ruleCode} (${v.requiredThreshold})`,
      reference: `${v.ruleCode} (NASA-STD-3001 Vol 2)`,
      ruleCode: v.ruleCode,
      proposedAction: fixAction,
      validatedAction: validated.valid ? validated : undefined,
    });
  }

  for (const warning of report.resources.warnings) {
    findings.push({
      id: `life-support-${warning.id}`,
      title: warning.title,
      description: warning.detail,
      severity: warning.severity === 'CRITICAL' ? 'critical' : warning.severity === 'WARNING' ? 'high' : 'low',
      provenance: 'verified_rule',
      affectedZoneIds: zones.filter((zone) => zone.type === 'eclss').map((zone) => zone.id),
      recommendedSolution: 'Review the flagged resource inventory or equipment capacity in Res.',
      expectedImprovement: 'Meet the mission endurance and throughput targets.',
      reference: warning.sourceRef,
    });
  }

  // 2. Engineering Assumption: Privacy check (Crew Quarters directly abutting noisy/social common bays)
  const sleepZones = zones.filter((z) => z.type === 'crew_quarters');
  const commonZones = zones.filter((z) => z.type === 'galley' || z.type === 'exercise' || z.type === 'hygiene');
  for (const slp of sleepZones) {
    const closeCommon = commonZones.filter(
      (c) => c.deck === slp.deck && Math.hypot(c.x - slp.x, c.y - slp.y) < 3.0
    );
    if (closeCommon.length > 0 && report.violations.every((v) => !v.affectedZoneIds.includes(slp.id))) {
      findings.push({
        id: `privacy-${slp.id}`,
        title: `Crew Privacy Buffer Tight Around ${slp.label}`,
        description: `${slp.label} sits close to shared social/hygiene bay (${closeCommon[0].label}) on Deck ${slp.deck + 1}. Long-duration missions benefit from Storage/acoustic privacy buffers.`,
        severity: 'low',
        provenance: 'engineering_assumption',
        affectedZoneIds: [slp.id, closeCommon[0].id],
        recommendedSolution: 'Insert Storage/Water Bags or Storm Shelter between Crew Quarters and shared common bays to enhance off-duty privacy.',
        expectedImprovement: 'Improves behavioral health & off-duty sleep privacy during 180d+ missions.',
        reference: 'NASA HIDH §6.2 & §8.4 (Behavioral Health & Privacy)',
      });
    }
  }

  // 3. Engineering Assumption: Multi-deck distribution & connectivity balance
  if (mission.hull.decks > 1 && zones.length >= 4) {
    const perDeckCounts = Array.from({ length: mission.hull.decks }, (_, d) =>
      zones.filter((z) => z.deck === d).length
    );
    const emptyDecks = perDeckCounts
      .map((cnt, idx) => (cnt === 0 ? idx + 1 : -1))
      .filter((d) => d > 0);
    if (emptyDecks.length > 0) {
      findings.push({
        id: `multideck-underutilized`,
        title: `Underutilized Deck Capacity (Deck ${emptyDecks.join(', ')} Empty)`,
        description: `${mission.hull.decks}-deck architecture currently leaves Deck ${emptyDecks.join(', ')} unpopulated while concentrating crew bays on occupied deck(s).`,
        severity: 'medium',
        provenance: 'engineering_assumption',
        affectedZoneIds: [],
        recommendedSolution: `Separate high-noise Exercise/ECLSS or Hygiene bays onto Deck ${emptyDecks[0]} using the vertical transfer hatch (${deckHeight.toFixed(1)}m deck pitch).`,
        expectedImprovement: 'Substantially improves acoustic isolation, corridor width, and behavioral zoning.',
        reference: 'NASA-STD-3001 Vol 2 §8.2 / §8.6 Multi-Level Habitability',
      });
    }
  }

  return findings;
}

/**
 * Compact, exact engineering context fed identically to Adaption AI backend endpoints and
 * training dataset generation so training & inference data schemas match 1:1.
 */
export function buildHabitatEngineeringContext(
  rawMission: MissionConfig,
  zones: ZoneNode[],
  report: EvaluationReport,
  extra?: {
    compareBaseline?: LayoutSnapshot;
    activeDeck?: number;
  }
) {
  const mission = sanitizeMissionConfig(rawMission);
  const bounds = getHullBounds(mission.hull);
  const resolved = getResolvedFootprint(mission.hull);

  const deckOccupancy = Array.from({ length: mission.hull.decks }, (_, d) => {
    const dz = zones.filter((z) => z.deck === d);
    return {
      deckIndex: d,
      deckNumber: d + 1,
      moduleCount: dz.length,
      footprintM2: Number(dz.reduce((acc, z) => acc + z.width * z.height, 0).toFixed(2)),
    };
  });

  const activeViolations = report.violations
    .filter((v) => v.severity !== 'PASS')
    .map((v) => ({
      id: v.id,
      ruleCode: v.ruleCode,
      category: v.category,
      severity: v.severity,
      title: v.title,
      measured: v.measuredValue,
      required: v.requiredThreshold,
      affectedZoneIds: v.affectedZoneIds,
    }));

  const context: Record<string, unknown> = {
    mission: {
      name: mission.name,
      crewSize: mission.crewSize,
      durationDays: mission.durationDays,
      gravity: mission.gravity,
    },
    hull: {
      type: mission.hull.type,
      footprintPreset: mission.hull.footprintPreset ?? 'legacy_hull',
      outerVertexCount: resolved.outer.length,
      internalHoleCount: resolved.holes.length,
      grossFootprintAreaM2: report.grossFootprintAreaM2,
      usableFootprintAreaM2: report.usableFootprintAreaM2,
      geometryValid: report.geometryValid,
      geometryErrors: report.geometryErrors,
      conceptualLayoutOnly: Boolean(report.conceptualLayoutNotice),
      diameterM: mission.hull.diameter,
      lengthM: mission.hull.length,
      decks: mission.hull.decks,
      deckHeightM: Number(bounds.deckHeight.toFixed(2)),
      wallThicknessM: bounds.wall,
      usableBoundsX: `[${resolved.usableBounds.minX.toFixed(2)}, ${resolved.usableBounds.maxX.toFixed(2)}]`,
      usableBoundsY: `[${resolved.usableBounds.minY.toFixed(2)}, ${resolved.usableBounds.maxY.toFixed(2)}]`,
    },
    activeDeck: extra?.activeDeck ?? 0,
    deckOccupancy,
    metrics: {
      modeledDesignScore: report.score,
      readinessScore: report.score,
      criticalCount: report.criticalCount,
      warningCount: report.warningCount,
      grossVolumeM3: report.grossVolumeM3,
      nhvM3: report.nhvM3,
      nhvPerCrewM3: report.nhvPerCrewM3,
      requiredNhvPerCrewM3: report.requiredNhvPerCrewM3,
      estimatedMassKg: report.estimatedMassKg,
      estimatedLaunchCostM: report.estimatedLaunchCostM,
      consumablesMassBasis: report.consumablesMassBasis,
      waterWallBonusGcm2: report.waterWall.shieldingBonusGcm2,
      doseSavedPct: report.waterWall.doseSavedPct,
      minCorridorLux: report.illuminance.minCorridorLux,
      stagnantZoneIds: report.stagnantZoneIds,
      egress: {
        overallReachable: report.egress.overallReachable,
        shelterReachable: report.egress.shelterReachable,
        worstAirlockDistM: report.egress.worstCaseDistanceM,
        worstAirlockTimeSec: report.egress.worstCaseTimeSec,
        worstShelterDistM: report.egress.worstShelterDistanceM,
        worstShelterTimeSec: report.egress.worstShelterTimeSec,
        bottleneckCount: report.egress.bottleneckPoints.length,
      },
    },
    resources: {
      status: report.resources.status,
      assessed: report.resources.assessed,
      modeledSupportedDays: report.resources.modeledSupportedDays,
      limitingSubsystem: report.resources.limitingSubsystem,
      reservesMet: report.resources.reservesMet,
      co2RemovalAdequate: report.resources.co2RemovalAdequate,
      carriedConsumablesMassKg: report.resources.carriedConsumablesMassKg,
      warnings: report.resources.warnings.map((w) => ({
        severity: w.severity,
        subsystem: w.subsystem,
        title: w.title,
        detail: w.detail,
      })),
    },
    zones: zones.map((z) => {
      const cat = getZoneEffectiveCatalog(z);
      return {
        id: z.id,
        type: z.type,
        label: z.label,
        deck: z.deck,
        x: z.x,
        y: z.y,
        width: z.width,
        height: z.height,
        volumeM3: Number((z.width * z.height * z.zHeight).toFixed(2)),
        rotation: z.rotation,
        locked: Boolean(z.locked),
        noiseEmitDba: cat.noiseEmitDba,
        illuminanceLux: cat.illuminanceLux,
        isWaterMassShield: cat.isWaterMassShield,
      };
    }),
    activeViolations,
  };

  if (extra?.compareBaseline) {
    const b = extra.compareBaseline;
    context.compareBaseline = {
      name: b.name,
      score: b.report.score,
      nhvPerCrewM3: b.report.nhvPerCrewM3,
      criticalCount: b.report.criticalCount,
      warningCount: b.report.warningCount,
      worstAirlockDistM: b.report.egress.worstCaseDistanceM,
      worstAirlockTimeSec: b.report.egress.worstCaseTimeSec,
      overallReachable: b.report.egress.overallReachable,
      estimatedMassKg: b.report.estimatedMassKg,
      estimatedLaunchCostM: b.report.estimatedLaunchCostM,
      acousticViolations: b.report.acousticPairs.filter((p) => p.violates).length,
      contamViolations: b.report.contaminationPairs.filter((p) => p.violates).length,
    };
  }

  return context;
}

/**
 * Generates and deterministically optimizes a complete multi-deck habitat from structured
 * Natural Language parameters, returning an evaluated MissionConfig + ZoneNode[].
 */
export function sizeCopilotResources(mission: MissionConfig, report: EvaluationReport): MissionConfig {
  const current = mission.resources;
  if (!current?.configured) {
    return {
      ...mission,
      resources: createOpenLoopBaselineResources(mission.crewSize, mission.durationDays, {
        reserveDays: 5,
        includeMinimalHygieneFlush: mission.durationDays >= 30,
      }),
    };
  }
  if (!report.resources.assessed || report.resources.status === 'incomplete') return mission;
  const { oxygen, potableWater, dryFood } = report.resources.subsystems;
  const topUp = (stored: number, balance: typeof oxygen) =>
    stored + Math.ceil(100 * (balance.shortfallKg +
      Math.max(0, balance.reserveRequiredKg - balance.endingInventoryKg))) / 100;
  return {
    ...mission,
    resources: {
      ...current,
      storedOxygenKg: topUp(current.storedOxygenKg, oxygen),
      storedPotableWaterKg: topUp(current.storedPotableWaterKg, potableWater),
      storedDryFoodKg: topUp(current.storedDryFoodKg, dryFood),
    },
  };
}

export function buildHabitatFromNaturalSpec(spec: NaturalLanguageHabitatSpec): {
  mission: MissionConfig;
  zones: ZoneNode[];
  report: EvaluationReport;
} {
  const defaultDiameter =
    spec.hullType === 'surface_dome'
      ? Math.max(8.5, Math.min(12.0, 6.5 + spec.crewSize * 0.45))
      : spec.decks >= 3
        ? Math.max(7.2, Math.min(10.0, 5.8 + spec.crewSize * 0.25))
        : Math.max(5.8, Math.min(9.5, 4.8 + spec.crewSize * 0.28));

  const defaultLength =
    spec.hullType === 'surface_dome'
      ? defaultDiameter
      : spec.decks >= 2
        ? Math.max(12.0, Math.min(18.0, 10.0 + spec.crewSize * 0.65))
        : Math.max(13.5, Math.min(20.0, 10.5 + spec.crewSize * 0.85));

  const mission = sanitizeMissionConfig({
    name: spec.name.slice(0, 80) || 'AI-Synthesized Habitat',
    crewSize: spec.crewSize,
    durationDays: spec.durationDays,
    gravity: spec.gravity,
    resources: createOpenLoopBaselineResources(spec.crewSize, spec.durationDays, {
      reserveDays: 5,
      includeMinimalHygieneFlush: spec.durationDays >= 30,
    }),
    hull: {
      type: spec.hullType,
      diameter: snapToGrid(spec.diameterM ?? defaultDiameter),
      length: snapToGrid(spec.lengthM ?? defaultLength),
      decks: spec.decks,
      wallThickness: 0.25,
    },
  });

  const requiredTypes: ZoneType[] = [];
  const bunkModules = Math.ceil(mission.crewSize / 2);
  for (let i = 0; i < bunkModules; i++) requiredTypes.push('crew_quarters');
  const hygCount = Math.ceil(mission.crewSize / 4);
  for (let i = 0; i < hygCount; i++) requiredTypes.push('hygiene');
  requiredTypes.push('galley', 'storm_shelter', 'eclss', 'airlock', 'storage');
  if (mission.durationDays >= 60) requiredTypes.push('medical');
  if (mission.durationDays > 30) requiredTypes.push('exercise');
  if (spec.priorities.some((p) => /storage|stow|shield|water/i.test(p))) {
    requiredTypes.push('storage');
  }
  for (const ext of spec.extraZones) {
    if (requiredTypes.length < 18) requiredTypes.push(ext);
  }

  const decks = mission.hull.decks;
  const assignDeck = (t: ZoneType, idx: number): number => {
    if (decks === 1) return 0;
    if (decks === 2) {
      if (t === 'exercise' || t === 'hygiene' || t === 'galley') return 1;
      if (t === 'crew_quarters' || t === 'storm_shelter' || t === 'storage' || t === 'eclss') return 0;
      return idx % 2;
    }
    // 3 decks: Deck 0 quiet sleep & storm shelter/storage buffer, Deck 1 mid galley/medical/eclss/airlock, Deck 2 active exercise/hygiene/storage
    if (t === 'crew_quarters' || t === 'storm_shelter') return 0;
    if (t === 'galley' || t === 'medical' || t === 'eclss' || t === 'airlock') return 1;
    if (t === 'exercise' || t === 'hygiene') return 2;
    return idx % decks;
  };

  let rawZones: ZoneNode[] = requiredTypes.map((type, idx) => {
    const cat = ZONE_CATALOG[type];
    return clampZoneToHull(
      {
        id: `nl-${type}-${idx + 1}`,
        type,
        label:
          requiredTypes.filter((t) => t === type).length > 1
            ? `${cat.label} #${requiredTypes.slice(0, idx + 1).filter((t) => t === type).length}`
            : cat.label,
        deck: assignDeck(type, idx),
        x: 1.0 + (idx % 4) * 2.25,
        y: idx % 2 === 0 ? 0.5 : 3.25,
        width: cat.defaultWidth,
        height: cat.defaultHeight,
        zHeight: cat.defaultZHeight,
        rotation: 0,
      },
      mission.hull
    );
  });

  // Ensure hull accommodates all zones comfortably, expanding dimensions cleanly if tight
  const opt = autoOptimizeLayout(mission, rawZones, 42);
  let zones = opt.zones;
  let finalMission = mission;
  let report = opt.afterReport;

  // If NHV is still below threshold for large crew/long mission, bump length/decks cleanly
  if (report.nhvPerCrewM3 < report.requiredNhvPerCrewM3 && finalMission.hull.decks < 3) {
    finalMission = sanitizeMissionConfig({
      ...finalMission,
      hull: { ...finalMission.hull, decks: finalMission.hull.decks + 1 },
    });
    const reOpt = autoOptimizeLayout(finalMission, zones, 42);
    zones = reOpt.zones;
    report = reOpt.afterReport;
  }

  return { mission: finalMission, zones, report };
}

export function diffViolations(
  beforeViolations: RuleViolation[],
  afterViolations: RuleViolation[]
): {
  resolvedViolations: RuleViolation[];
  remainingViolations: RuleViolation[];
} {
  const afterOpenIds = new Set(
    afterViolations.filter((v) => v.severity !== 'PASS').map((v) => v.id)
  );
  const resolvedViolations = beforeViolations.filter(
    (v) => v.severity !== 'PASS' && !afterOpenIds.has(v.id)
  );
  const remainingViolations = afterViolations.filter((v) => v.severity !== 'PASS');
  return { resolvedViolations, remainingViolations };
}

/**
 * Compares AI-seeded optimization against pure deterministic math optimization,
 * enforcing hard constraints strictly above score deltas, and records exact
 * accepted/rejected action decisions, resource effects, and source-backed vs AI-advice separation.
 */
export function buildHybridOptimizationProposal(
  rawMission: MissionConfig,
  rawZones: ZoneNode[],
  proposedActions: unknown[],
  activeDeck = 0,
  meta?: {
    id?: string;
    strategySummary?: string;
    reasons?: string[];
    usage?: AiUsageTelemetry;
  }
): AiProposalCandidate {
  const mission = sanitizeMissionConfig(rawMission);
  const zones = structuredClone(rawZones);
  const beforeReport = evaluateHabitat(mission, zones);

  const batch = validateActionBatch(mission, zones, proposedActions, activeDeck);
  const optOptions = { synthesizeMissingRequired: true, preferredDeck: activeDeck };
  const baselineOpt = autoOptimizeLayout(mission, zones, 42, optOptions);
  const aiSeededOpt = batch.validatedActions.length > 0
    ? autoOptimizeLayout(batch.finalMission, batch.finalZones, 42, optOptions)
    : baselineOpt;

  const aiHardCheck = verifyAiHardConstraints(
    mission,
    zones,
    batch.finalMission,
    aiSeededOpt.zones,
    beforeReport,
    aiSeededOpt.afterReport,
    true
  );
  const detHardCheck = verifyAiHardConstraints(
    mission,
    zones,
    mission,
    baselineOpt.zones,
    beforeReport,
    baselineOpt.afterReport,
    true
  );

  // Higher score NEVER overrides failed hard constraints!
  let useAiSeeded = false;
  let optimizationWinner: 'ai_seeded' | 'deterministic_math' | 'tied' = 'deterministic_math';
  if (aiHardCheck.passed && !detHardCheck.passed) {
    useAiSeeded = true;
    optimizationWinner = 'ai_seeded';
  } else if (!aiHardCheck.passed && detHardCheck.passed) {
    useAiSeeded = false;
    optimizationWinner = 'deterministic_math';
  } else if (aiSeededOpt.afterReport.score > baselineOpt.afterReport.score) {
    useAiSeeded = true;
    optimizationWinner = 'ai_seeded';
  } else if (aiSeededOpt.afterReport.score < baselineOpt.afterReport.score) {
    useAiSeeded = false;
    optimizationWinner = 'deterministic_math';
  } else if (aiSeededOpt.afterReport.criticalCount < baselineOpt.afterReport.criticalCount) {
    useAiSeeded = true;
    optimizationWinner = 'ai_seeded';
  } else if (aiSeededOpt.afterReport.criticalCount > baselineOpt.afterReport.criticalCount) {
    useAiSeeded = false;
    optimizationWinner = 'deterministic_math';
  } else {
    useAiSeeded = batch.validatedActions.length > 0;
    optimizationWinner = batch.validatedActions.length > 0 ? 'tied' : 'deterministic_math';
  }

  let chosenZones = useAiSeeded ? aiSeededOpt.zones : baselineOpt.zones;
  let chosenReport = useAiSeeded ? aiSeededOpt.afterReport : baselineOpt.afterReport;
  let chosenMission = useAiSeeded ? batch.finalMission : mission;
  let chosenHardCheck = useAiSeeded ? aiHardCheck : detHardCheck;

  // Fallback safely to original layout if neither candidate clears hard constraints
  if (!chosenHardCheck.passed) {
    chosenZones = zones;
    chosenReport = beforeReport;
    chosenMission = mission;
    chosenHardCheck = verifyAiHardConstraints(
      mission,
      zones,
      mission,
      zones,
      beforeReport,
      beforeReport,
      false
    );
  }

  const reasonMap = new Map<string, string>();
  for (const va of batch.validatedActions) {
    if ('zoneId' in va.action && va.action.zoneId) {
      reasonMap.set(va.action.zoneId, va.action.reason);
    }
  }

  const changes = computeZoneChangesDiff(zones, chosenZones, reasonMap);
  const { resolvedViolations, remainingViolations } = diffViolations(
    beforeReport.violations,
    chosenReport.violations
  );

  const acceptedActions: AiActionDecisionSummary[] = batch.validatedActions.map((va) => ({
    actionSummary: va.actionSummary,
    reason: va.action.reason,
    scoreDelta: va.scoreDelta,
  }));
  const rejectedActions: AiActionDecisionSummary[] = batch.rejectedActions.map((ra) => ({
    actionSummary: ra.actionSummary,
    reason: ra.action.reason,
    rejectionReason: ra.rejectionReason ?? 'Rejected by deterministic geometry/hard-constraint validator.',
  }));

  const resourceImpactSummary = !beforeReport.resources.assessed
    ? 'Resource endurance is Not Assessed on this layout (no explicit inventory/equipment configuration).'
    : `Supported endurance: ${beforeReport.resources.modeledSupportedDays}d → ${chosenReport.resources.modeledSupportedDays}d (Status: ${chosenReport.resources.status}; Limiting: ${chosenReport.resources.limitingSubsystem}). Layout changes do not modify configured consumables or hardware capacities.`;

  const sourceBackedNotes = [
    `${ENGINEERING_REFERENCES_BY_ID['nasa-std-3001-vol2']?.title}: Sleep noise ≤50 dBA, hygiene bio-isolation ≥3.0m, 0.25m A* egress corridors, lighting ≥108 lux.`,
    `${ENGINEERING_REFERENCES_BY_ID['ntrs-20160005782-table1']?.title}: Metabolic consumption rates kept separate from spatial layout readiness score.`,
  ];

  const aiAdviceNotes =
    meta?.reasons && meta.reasons.length > 0
      ? meta.reasons
      : meta?.strategySummary
        ? [meta.strategySummary]
        : [];

  return {
    id: meta?.id ?? `ai-opt-${Date.now().toString(36)}`,
    title: 'Adaption AI + Deterministic Math Optimization',
    strategySummary:
      meta?.strategySummary ||
      'Evaluated AI-seeded proposals side-by-side against pure deterministic optimization under hard geometric and resource constraints.',
    beforeMission: mission,
    beforeZones: zones,
    beforeReport,
    afterMission: chosenMission,
    afterZones: chosenZones,
    afterReport: chosenReport,
    changes,
    reasons: aiAdviceNotes.length > 0 ? aiAdviceNotes : ['Deterministic layout optimization'],
    resolvedViolations,
    remainingViolations,
    aiGuidedActionsApplied: batch.validatedActions.length,
    aiGuidedActionsRejected: batch.rejectedActions.length,
    deterministicBaseline: {
      score: baselineOpt.afterReport.score,
      criticalCount: baselineOpt.afterReport.criticalCount,
      warningCount: baselineOpt.afterReport.warningCount,
      worstEgressM: baselineOpt.afterReport.egress.worstCaseDistanceM,
    },
    optimizationWinner,
    acceptedActions,
    rejectedActions,
    hardConstraintChecks: chosenHardCheck.checks,
    resourceImpactSummary,
    sourceBackedNotes,
    aiAdviceNotes,
    ...(meta?.usage ? { usage: meta.usage } : {}),
    disclaimer: NON_CERTIFICATION_DISCLAIMER,
  };
}
