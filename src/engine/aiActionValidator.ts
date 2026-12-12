import { z } from 'zod';
import {
  AddableZoneType,
  AiFinding,
  AiProposedAction,
  AiZoneChange,
  NaturalLanguageHabitatSpec,
  ValidatedAiAction,
} from '../types/ai';
import {
  EvaluationReport,
  LayoutSnapshot,
  MissionConfig,
  RuleViolation,
  ZoneNode,
  ZoneType,
} from '../types/habitat';
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';
import {
  clampZoneToHull,
  getHullBounds,
  getRectOverlapArea,
  isRectInsideHull,
  sanitizeMissionConfig,
  snapToGrid,
} from './hullMath';
import { evaluateHabitat } from './ruleEngine';
import { applyTargetedRuleFix } from './targetedFix';
import { autoOptimizeLayout } from './autoOptimize';

export const NON_CERTIFICATION_DISCLAIMER =
  'Design Evaluation Notice: Scores and AI recommendations are engineering heuristics informed by NASA-STD-3001 & HIDH guidelines—NOT formal NASA flight certification or human-rating approval.';

const ADDABLE_ZONE_TYPES: [AddableZoneType, ...AddableZoneType[]] = [
  'crew_quarters',
  'galley',
  'hygiene',
  'exercise',
  'eclss',
  'medical',
  'airlock',
  'storm_shelter',
  'stowage',
];

export const AiProposedActionSchema: z.ZodType<AiProposedAction> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('move_zone'),
    zoneId: z.string().min(1).max(80),
    x: z.number().finite().min(0).max(30),
    y: z.number().finite().min(0).max(20),
    deck: z.number().int().min(0).max(2).optional(),
    reason: z.string().min(1).max(320),
  }),
  z.object({
    type: z.literal('resize_zone'),
    zoneId: z.string().min(1).max(80),
    width: z.number().finite().min(0.75).max(12),
    height: z.number().finite().min(0.75).max(12),
    reason: z.string().min(1).max(320),
  }),
  z.object({
    type: z.literal('move_zone_deck'),
    zoneId: z.string().min(1).max(80),
    targetDeck: z.number().int().min(0).max(2),
    x: z.number().finite().min(0).max(30).optional(),
    y: z.number().finite().min(0).max(20).optional(),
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
    zoneType: z.enum(ADDABLE_ZONE_TYPES),
    deck: z.number().int().min(0).max(2).optional(),
    x: z.number().finite().min(0).max(30).optional(),
    y: z.number().finite().min(0).max(20).optional(),
    reason: z.string().min(1).max(320),
  }),
  z.object({
    type: z.literal('apply_rule_fix'),
    violationId: z.string().min(1).max(80),
    reason: z.string().min(1).max(320),
  }),
]);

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
  const peers = existingZones.filter((z) => z.deck === deck && z.id !== excludeId);
  let best: { x: number; y: number } | null = null;
  let bestDist = Infinity;

  for (let py = snapToGrid(bounds.wall + 0.25); py <= bounds.depth - bounds.wall - height + 1e-6; py += 0.25) {
    for (let px = snapToGrid(bounds.wall + 0.25); px <= bounds.width - bounds.wall - width + 1e-6; px += 0.25) {
      const sx = snapToGrid(px);
      const sy = snapToGrid(py);
      if (!isRectInsideHull(sx, sy, width, height, hull)) continue;
      const probe: ZoneNode = {
        id: '__slot__',
        type: 'stowage',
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
    const fixed = applyTargetedRuleFix(mission, zones, action.violationId, activeDeck);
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
        description: `${slp.label} sits close to shared social/hygiene bay (${closeCommon[0].label}) on Deck ${slp.deck + 1}. Long-duration missions benefit from Stowage/acoustic privacy buffers.`,
        severity: 'low',
        provenance: 'engineering_assumption',
        affectedZoneIds: [slp.id, closeCommon[0].id],
        recommendedSolution: 'Insert Stowage/Water Bags or Storm Shelter between Crew Quarters and shared common bays to enhance off-duty privacy.',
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
      diameterM: mission.hull.diameter,
      lengthM: mission.hull.length,
      decks: mission.hull.decks,
      deckHeightM: Number(bounds.deckHeight.toFixed(2)),
      wallThicknessM: bounds.wall,
      usableBoundsX: `[${bounds.wall}, ${(bounds.width - bounds.wall).toFixed(2)}]`,
      usableBoundsY: `[${bounds.wall}, ${(bounds.depth - bounds.wall).toFixed(2)}]`,
    },
    activeDeck: extra?.activeDeck ?? 0,
    deckOccupancy,
    metrics: {
      readinessScore: report.score,
      criticalCount: report.criticalCount,
      warningCount: report.warningCount,
      grossVolumeM3: report.grossVolumeM3,
      nhvM3: report.nhvM3,
      nhvPerCrewM3: report.nhvPerCrewM3,
      requiredNhvPerCrewM3: report.requiredNhvPerCrewM3,
      estimatedMassKg: report.estimatedMassKg,
      estimatedLaunchCostM: report.estimatedLaunchCostM,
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
  requiredTypes.push('galley', 'storm_shelter', 'eclss', 'airlock', 'stowage');
  if (mission.durationDays >= 60) requiredTypes.push('medical');
  if (mission.durationDays > 30) requiredTypes.push('exercise');
  if (spec.priorities.some((p) => /storage|stow|shield|water/i.test(p))) {
    requiredTypes.push('stowage');
  }
  for (const ext of spec.extraZones) {
    if (requiredTypes.length < 18) requiredTypes.push(ext);
  }

  const decks = mission.hull.decks;
  const assignDeck = (t: ZoneType, idx: number): number => {
    if (decks === 1) return 0;
    if (decks === 2) {
      if (t === 'exercise' || t === 'hygiene' || t === 'galley') return 1;
      if (t === 'crew_quarters' || t === 'storm_shelter' || t === 'stowage' || t === 'eclss') return 0;
      return idx % 2;
    }
    // 3 decks: Deck 0 quiet sleep & storm shelter/stowage buffer, Deck 1 mid galley/medical/eclss/airlock, Deck 2 active exercise/hygiene/stowage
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
