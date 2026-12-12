import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HABITAT_PRESETS } from '../../src/data/presets';
import {
  buildHabitatEngineeringContext,
  buildHabitatFromNaturalSpec,
  generateDeterministicSafetyFindings,
  validateActionBatch,
  validateAndSimulateAiAction,
} from '../../src/engine/aiActionValidator';
import { autoOptimizeLayout } from '../../src/engine/autoOptimize';
import {
  clampZoneToHull,
  getHullBounds,
  sanitizeMissionConfig,
  sanitizeZoneNode,
  snapToGrid,
} from '../../src/engine/hullMath';
import { evaluateHabitat } from '../../src/engine/ruleEngine';
import { evaluateStormShelterStress, getStormPreset } from '../../src/services/noaaSpaceWeather';
import { AiProposedAction } from '../../src/types/ai';
import { GravityRegime, HullType, MissionConfig, ZoneNode, ZoneType } from '../../src/types/habitat';

export type DatasetTaskType = 'copilot_qa' | 'safety_audit' | 'layout_fix' | 'nl_to_spec';

export interface HabitatDatasetRow {
  id: string;
  split: 'train' | 'eval';
  taskType: DatasetTaskType;
  scenarioHash: string;
  provenance: 'deterministic_engine_synthetic';
  verifiedSources: string[];
  prompt: string;
  completion: string;
  metadata: {
    gravity: GravityRegime;
    hullType: HullType;
    decks: number;
    crewSize: number;
    durationDays: number;
    readinessScore: number;
    criticalCount: number;
    warningCount: number;
    expectedViolationIds: string[];
  };
}

interface ScenarioSeed {
  scenarioId: string;
  mission: MissionConfig;
  zones: ZoneNode[];
  label: string;
  variantKind: 'nominal' | 'fault_injected';
}

const VERIFIED_SOURCES = [
  'NASA-STD-3001 Vol 2 Rev C/D [V2 6078/6079] Acoustics (NC-40 sleep curve; studio heuristic ≤50 dBA continuous)',
  'NASA-STD-3001 Vol 2 [V2 6095] Radiation & TransHab Water-Wall',
  'NASA-STD-3001 Vol 2 §6.2 CO2 IMV Ventilation',
  'NASA-STD-3001 Vol 2 §7.4 Bio-Contamination Separation (≥3.0m)',
  'NASA-STD-3001 Vol 2 §8.2 Net Habitable Volume & NASA/TM-2015-218564',
  'NASA-STD-3001 Vol 2 Table 8.7-1 Illuminance (≥108 lux & circadian buffer)',
  'NASA-STD-3001 Vol 2 [V2 8011] Microgravity Local-Vertical Reference',
  'NASA HIDH (NASA/SP-2010-3407) & ESA Columbus Acoustic Heritage',
];

function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashObject(val: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(val)).digest('hex').slice(0, 16);
}

function buildScenarioPool(): ScenarioSeed[] {
  const pool: ScenarioSeed[] = [];
  const rng = createRng(20260401);

  // 1. Seed from all 5 curated presets (both original & auto-optimized states)
  for (const preset of HABITAT_PRESETS) {
    const mission = sanitizeMissionConfig(structuredClone(preset.mission));
    const zones = structuredClone(preset.zones).map((z) => clampZoneToHull(z, mission.hull));
    pool.push({
      scenarioId: `preset-${preset.id}`,
      mission,
      zones,
      label: preset.name,
      variantKind: preset.id.includes('faulty') ? 'fault_injected' : 'nominal',
    });

    const opt = autoOptimizeLayout(mission, zones, 42);
    pool.push({
      scenarioId: `preset-${preset.id}-opt`,
      mission,
      zones: opt.zones,
      label: `${preset.name} (Optimized)`,
      variantKind: 'nominal',
    });
  }

  // 2. Parametric orbital, lunar, and Martian multi-deck variants
  const configs: Array<{
    env: string;
    gravity: GravityRegime;
    hullType: HullType;
    decks: number;
    crewSize: number;
    durationDays: number;
  }> = [
    { env: 'LEO Orbital Lab', gravity: '0g', hullType: 'rigid_cylinder', decks: 1, crewSize: 4, durationDays: 90 },
    { env: 'LEO Deep-Space Transit', gravity: '0g', hullType: 'inflatable', decks: 2, crewSize: 6, durationDays: 180 },
    { env: 'Lunar Shackleton Dome', gravity: '1/6g', hullType: 'surface_dome', decks: 2, crewSize: 4, durationDays: 180 },
    { env: 'Lunar Outpost Extension', gravity: '1/6g', hullType: 'surface_dome', decks: 3, crewSize: 6, durationDays: 365 },
    { env: 'Mars Transit 3-Deck', gravity: '0g', hullType: 'rigid_cylinder', decks: 3, crewSize: 6, durationDays: 500 },
    { env: 'Mars Jezero Surface Hab', gravity: '3/8g', hullType: 'rigid_cylinder', decks: 2, crewSize: 8, durationDays: 540 },
    { env: 'Mars Inflatable Dome', gravity: '3/8g', hullType: 'surface_dome', decks: 2, crewSize: 6, durationDays: 365 },
    { env: 'Cislunar Gateway Node', gravity: '0g', hullType: 'rigid_cylinder', decks: 1, crewSize: 4, durationDays: 60 },
    { env: 'Commercial LEO Station', gravity: '0g', hullType: 'inflatable', decks: 3, crewSize: 8, durationDays: 240 },
    { env: 'Short Sortie Lunar Hab', gravity: '1/6g', hullType: 'rigid_cylinder', decks: 1, crewSize: 2, durationDays: 30 },
    { env: 'Large Mars Base', gravity: '3/8g', hullType: 'inflatable', decks: 3, crewSize: 10, durationDays: 720 },
    { env: 'High-Crew LEO Hub', gravity: '0g', hullType: 'rigid_cylinder', decks: 2, crewSize: 12, durationDays: 180 },
  ];

  const zoneMutators = [
    // Nominal optimized baseline
    (m: MissionConfig, zs: ZoneNode[]) => {
      void m;
      return zs;
    },
    // Mutation A: Noise-to-sleep collision (move exercise adjacent to crew_quarters on same deck)
    (m: MissionConfig, zs: ZoneNode[]) => {
      const cq = zs.find((z) => z.type === 'crew_quarters');
      const ex = zs.find((z) => z.type === 'exercise');
      if (!cq || !ex) return zs;
      const moved = clampZoneToHull({ ...ex, deck: cq.deck, x: cq.x + cq.width, y: cq.y }, m.hull);
      return zs.map((z) => (z.id === ex.id ? moved : z));
    },
    // Mutation B: Hygiene contamination near galley
    (m: MissionConfig, zs: ZoneNode[]) => {
      const gal = zs.find((z) => z.type === 'galley');
      const hyg = zs.find((z) => z.type === 'hygiene');
      if (!gal || !hyg) return zs;
      const moved = clampZoneToHull({ ...hyg, deck: gal.deck, x: gal.x + gal.width, y: gal.y }, m.hull);
      return zs.map((z) => (z.id === hyg.id ? moved : z));
    },
    // Mutation C: Corridor blockage on Deck 0 midY
    (m: MissionConfig, zs: ZoneNode[]) => {
      const bounds = getHullBounds(m.hull);
      const blocker = zs.find((z) => z.deck === 0 && z.type !== 'airlock');
      if (!blocker) return zs;
      const moved = clampZoneToHull(
        { ...blocker, x: snapToGrid(bounds.width * 0.5 - 0.75), y: snapToGrid(bounds.depth * 0.5 - 1.75), height: 3.5 },
        m.hull
      );
      return zs.map((z) => (z.id === blocker.id ? moved : z));
    },
    // Mutation D: Inter-deck vibration (place exercise on adjacent deck above crew_quarters)
    (m: MissionConfig, zs: ZoneNode[]) => {
      if (m.hull.decks < 2) return zs;
      const cq = zs.find((z) => z.type === 'crew_quarters' && z.deck === 0);
      const ex = zs.find((z) => z.type === 'exercise');
      if (!cq || !ex) return zs;
      const moved = clampZoneToHull({ ...ex, deck: 1, x: cq.x, y: cq.y }, m.hull);
      return zs.map((z) => (z.id === ex.id ? moved : z));
    },
    // Mutation E: 0g rotation skew
    (m: MissionConfig, zs: ZoneNode[]) => {
      void m;
      const cq = zs.find((z) => z.type === 'crew_quarters');
      if (!cq) return zs;
      return zs.map((z) =>
        z.id === cq.id ? { ...z, rotation: 90 as const, width: cq.height, height: cq.width } : z
      );
    },
    // Mutation F: Missing storm shelter + missing exercise edge case
    (m: MissionConfig, zs: ZoneNode[]) => {
      void m;
      return zs.filter((z) => z.type !== 'storm_shelter');
    },
    // Mutation G: Undersized hull NHV stress
    (m: MissionConfig, zs: ZoneNode[]) => {
      void m;
      return zs;
    },
    // Mutation H: Circadian light-spill (galley abutting crew quarters)
    (m: MissionConfig, zs: ZoneNode[]) => {
      const cq = zs.find((z) => z.type === 'crew_quarters');
      const gal = zs.find((z) => z.type === 'galley');
      if (!cq || !gal) return zs;
      const moved = clampZoneToHull({ ...gal, deck: cq.deck, x: cq.x + cq.width, y: cq.y }, m.hull);
      return zs.map((z) => (z.id === gal.id ? moved : z));
    },
    // Mutation I: Remove storage + displace ECLSS far away -> CO2 stagnation
    (m: MissionConfig, zs: ZoneNode[]) => {
      const bounds = getHullBounds(m.hull);
      return zs.map((z) =>
        z.type === 'eclss'
          ? clampZoneToHull({ ...z, x: bounds.width - bounds.wall - z.width - 0.5, y: bounds.wall + 0.25 }, m.hull)
          : z
      );
    },
    // Mutation J: Random grid jitter introducing natural multi-constraint interactions
    (m: MissionConfig, zs: ZoneNode[]) => {
      const bounds = getHullBounds(m.hull);
      return zs.map((z) => {
        if (z.type === 'airlock') return z;
        const jx = snapToGrid((rng() - 0.5) * 2.5);
        const jy = snapToGrid((rng() - 0.5) * 1.5);
        const altDeck = m.hull.decks > 1 && rng() < 0.25 ? Math.floor(rng() * m.hull.decks) : z.deck;
        return clampZoneToHull(
          {
            ...z,
            deck: altDeck,
            x: Math.max(bounds.wall + 0.25, z.x + jx),
            y: Math.max(bounds.wall + 0.25, z.y + jy),
          },
          m.hull
        );
      });
    },
  ];

  configs.forEach((cfg, cIdx) => {
    const baseBuilt = buildHabitatFromNaturalSpec({
      name: cfg.env,
      crewSize: cfg.crewSize,
      durationDays: cfg.durationDays,
      gravity: cfg.gravity,
      hullType: cfg.hullType,
      decks: cfg.decks,
      priorities: ['privacy', 'emergency egress'],
      extraZones: [],
    });

    zoneMutators.forEach((mutator, mIdx) => {
      let mission = structuredClone(baseBuilt.mission);
      if (mIdx === 6) {
        // Shrink hull to stress NHV threshold
        mission = sanitizeMissionConfig({
          ...mission,
          hull: {
            ...mission.hull,
            diameter: Math.max(4.4, mission.hull.diameter - 1.6),
            length: Math.max(7.0, mission.hull.length - 3.5),
            decks: 1,
          },
        });
      }
      const nextZones = mutator(mission, structuredClone(baseBuilt.zones)).map((z) =>
        clampZoneToHull(z, mission.hull)
      );
      pool.push({
        scenarioId: `cfg-${cIdx}-mut-${mIdx}`,
        mission,
        zones: nextZones,
        label: `${cfg.env} Variant ${mIdx}`,
        variantKind: mIdx === 0 ? 'nominal' : 'fault_injected',
      });
    });
  });

  // Add second randomized perturbation wave across presets + configs so we exceed 380 unique scenarios (>=1,100 train rows)
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < configs.length; i++) {
      const cfg = configs[i];
      const base = buildHabitatFromNaturalSpec({
        name: `${cfg.env} R${pass + 1}`,
        crewSize: Math.max(2, Math.min(12, cfg.crewSize + (pass === 0 ? 1 : pass === 1 ? -1 : 2))),
        durationDays: cfg.durationDays + pass * 55,
        gravity: cfg.gravity,
        hullType: cfg.hullType,
        decks: cfg.decks,
        priorities: pass === 0 ? ['storage', 'radiation shield'] : ['privacy', 'acoustics'],
        extraZones: pass === 0 ? ['medical'] : pass === 2 ? ['crew_quarters'] : ['storage'],
      });
      for (const mIdx of [0, 1, 2, 3, 4, 8, 9, 10]) {
        const mutZones = zoneMutators[mIdx](base.mission, structuredClone(base.zones)).map((z) =>
          clampZoneToHull(z, base.mission.hull)
        );
        pool.push({
          scenarioId: `wave-${pass}-${i}-${mIdx}`,
          mission: base.mission,
          zones: mutZones,
          label: `${cfg.env} Wave-${pass} Mut-${mIdx}`,
          variantKind: mIdx === 0 ? 'nominal' : 'fault_injected',
        });
      }
    }
  }

  return pool;
}

function buildRowsForScenario(
  scenario: ScenarioSeed,
  split: 'train' | 'eval',
  scenarioHash: string,
  rowIndexRef: { n: number }
): HabitatDatasetRow[] {
  const rows: HabitatDatasetRow[] = [];
  const { mission, zones } = scenario;
  const rep = evaluateHabitat(mission, zones);
  const ctx = buildHabitatEngineeringContext(mission, zones, rep, { activeDeck: 0 });
  const openViolations = rep.violations.filter((v) => v.severity !== 'PASS');
  const stormX10 = evaluateStormShelterStress(mission, zones, rep, getStormPreset('extreme_x10'));

  const baseMeta = {
    gravity: mission.gravity,
    hullType: mission.hull.type,
    decks: mission.hull.decks,
    crewSize: mission.crewSize,
    durationDays: mission.durationDays,
    readinessScore: rep.score,
    criticalCount: rep.criticalCount,
    warningCount: rep.warningCount,
    expectedViolationIds: openViolations.map((v) => v.id),
  };

  // 2. Task 3: Layout Optimization / Targeted Fix Proposal (run autoOptimizeLayout ONCE per scenario,
  // then simulate & validate sequential actions so 100% of ground-truth trajectories pass validateActionBatch)
  const opt = autoOptimizeLayout(mission, zones, 42);
  const pendingMoves: Array<{ zoneId: string; action: AiProposedAction }> = [];
  for (const afterZ of opt.zones) {
    const beforeZ = zones.find((b) => b.id === afterZ.id);
    if (!beforeZ || beforeZ.locked) continue;
    const dx = Math.abs(afterZ.x - beforeZ.x);
    const dy = Math.abs(afterZ.y - beforeZ.y);
    if (afterZ.deck !== beforeZ.deck) {
      pendingMoves.push({
        zoneId: afterZ.id,
        action: {
          type: 'move_zone_deck',
          zoneId: afterZ.id,
          targetDeck: afterZ.deck,
          x: afterZ.x,
          y: afterZ.y,
          reason: `Move ${afterZ.label} to Deck ${afterZ.deck + 1} for acoustic/bio isolation and corridor clearance.`,
        },
      });
    } else if (afterZ.rotation !== beforeZ.rotation) {
      pendingMoves.push({
        zoneId: afterZ.id,
        action: {
          type: 'rotate_zone',
          zoneId: afterZ.id,
          rotation: afterZ.rotation,
          reason: `Align ${afterZ.label} to ${afterZ.rotation}° for 0g local-vertical consistency ([V2 8011]).`,
        },
      });
    } else if (dx > 0.25 || dy > 0.25) {
      pendingMoves.push({
        zoneId: afterZ.id,
        action: {
          type: 'move_zone',
          zoneId: afterZ.id,
          deck: afterZ.deck,
          x: afterZ.x,
          y: afterZ.y,
          reason: `Reposition ${afterZ.label} to clear ≥1.0m central A* egress corridor & meet NASA-STD-3001 separation.`,
        },
      });
    }
  }

  let simZones = structuredClone(zones);
  const resolvedMoveZoneIds = new Set<string>();
  const validatedMoves: AiProposedAction[] = [];

  for (let pass = 0; pass < 3 && validatedMoves.length < 6; pass++) {
    let madeProgress = false;
    for (const cand of pendingMoves) {
      if (validatedMoves.length >= 6) break;
      if (resolvedMoveZoneIds.has(cand.zoneId)) continue;
      const sim = validateAndSimulateAiAction(mission, simZones, cand.action, 0);
      if (sim.valid && sim.previewZones) {
        validatedMoves.push(sim.action);
        simZones = sim.previewZones;
        resolvedMoveZoneIds.add(cand.zoneId);
        madeProgress = true;
      }
    }
    if (!madeProgress) break;
  }

  if (validatedMoves.length === 0 && openViolations.length > 0) {
    for (const v of openViolations.slice(0, 2)) {
      const sim = validateAndSimulateAiAction(
        mission,
        simZones,
        { type: 'apply_rule_fix', violationId: v.id, reason: v.recommendation },
        0
      );
      if (
        sim.valid &&
        sim.previewZones &&
        (sim.afterScore > sim.beforeScore || sim.resolvedViolationCount > 0)
      ) {
        validatedMoves.push(sim.action);
        simZones = sim.previewZones;
        break;
      }
    }
  }

  const batch = validateActionBatch(mission, zones, validatedMoves, 0);
  const cleanProposedActions = batch.validatedActions.map((v) => v.action);
  const batchAfterReport = evaluateHabitat(batch.finalMission, batch.finalZones);

  // Task 1: Copilot Q&A grounded in exact NASA-STD-3001 metrics
  const qSuitability = `Evaluate whether '${mission.name}' (${mission.hull.type}, ${mission.hull.diameter}m × ${mission.hull.length}m, ${mission.hull.decks} deck(s), ${mission.gravity}) is suitable for ${mission.crewSize} crew over ${mission.durationDays} days. Explain every blocking or warning issue and propose a validated fix if any rule fails.`;
  const firstOpen = openViolations[0];
  let copilotAction: AiProposedAction[] = [];
  if (firstOpen) {
    if (cleanProposedActions[0]) {
      const preferredVal = validateAndSimulateAiAction(mission, zones, cleanProposedActions[0], 0);
      if (preferredVal.valid) {
        copilotAction = [preferredVal.action];
      }
    }
    if (copilotAction.length === 0) {
      const fallbackVal = validateAndSimulateAiAction(
        mission,
        zones,
        { type: 'apply_rule_fix', violationId: firstOpen.id, reason: firstOpen.recommendation },
        0
      );
      if (fallbackVal.valid) {
        copilotAction = [fallbackVal.action];
      }
    }
  }

  const answerText =
    openViolations.length === 0
      ? `${mission.name} scores ${rep.score}/100 with 0 critical or warning findings. NHV is ${rep.nhvPerCrewM3} m³/crew against the ${rep.requiredNhvPerCrewM3} m³/crew ${mission.durationDays}-day NASA-STD-3001 Vol 2 §8.2 requirement, all modules reach the Airlock in ≤ ${rep.egress.worstCaseDistanceM.toFixed(1)}m (${rep.egress.worstCaseTimeSec}s), and TransHab water walls provide +${rep.waterWall.shieldingBonusGcm2} g/cm² SPE shielding (${stormX10.shieldedDoseMsv} mSv projected under X10 storm). Note: this readiness score is an engineering heuristic, not formal NASA safety certification.`
      : `${mission.name} scores ${rep.score}/100 with ${rep.criticalCount} critical and ${rep.warningCount} warning findings across ${zones.length} zones. NHV is ${rep.nhvPerCrewM3}/${rep.requiredNhvPerCrewM3} m³/crew and worst-case A* airlock egress is ${rep.egress.overallReachable ? `${rep.egress.worstCaseDistanceM.toFixed(1)}m` : 'BLOCKED'}. Primary issues: ${openViolations.slice(0, 3).map((v) => `${v.ruleCode} (${v.title}: ${v.measuredValue})`).join('; ')}. Addressing '${openViolations[0].title}' resolves ${openViolations[0].ruleCode}.`;

  rows.push({
    id: `row-${++rowIndexRef.n}`,
    split,
    taskType: 'copilot_qa',
    scenarioHash,
    provenance: 'deterministic_engine_synthetic',
    verifiedSources: VERIFIED_SOURCES.slice(0, 4),
    prompt: JSON.stringify({
      task: 'Answer the designer engineering question accurately using the live habitat state and propose validated actions where helpful.',
      question: qSuitability,
      conversationHistory: [],
      habitatContext: ctx,
    }),
    completion: JSON.stringify({
      answer: answerText,
      findings: openViolations.slice(0, 4).map((v) => ({
        title: v.title,
        description: v.detail,
        severity: v.severity === 'CRITICAL' ? 'critical' : 'high',
        affectedZoneIds: v.affectedZoneIds,
        recommendedSolution: v.recommendation,
        expectedImprovement: `Satisfies ${v.ruleCode} (${v.requiredThreshold})`,
        reference: v.ruleCode,
      })),
      recommendedActions: copilotAction,
      references: [
        'NASA-STD-3001 Vol 2 §8.2 (NHV)',
        ...openViolations.slice(0, 2).map((v) => v.ruleCode),
      ],
    }),
    metadata: baseMeta,
  });

  // Task 2: Safety & Habitability Audit (verified rules + human-factors assumptions)
  const safetyFindings = generateDeterministicSafetyFindings(mission, zones, rep, 0);
  rows.push({
    id: `row-${++rowIndexRef.n}`,
    split,
    taskType: 'safety_audit',
    scenarioHash,
    provenance: 'deterministic_engine_synthetic',
    verifiedSources: VERIFIED_SOURCES,
    prompt: JSON.stringify({
      task: 'Identify deeper human-factors, privacy, circulation bottlenecks, multi-deck connectivity, and storage accessibility issues NOT already covered by verifiedViolations.',
      habitatContext: ctx,
    }),
    completion: JSON.stringify({
      summary: `Evaluated ${zones.length} modules on ${mission.hull.decks} deck(s) (${mission.gravity}). Score=${rep.score}/100 (${rep.criticalCount} critical, ${rep.warningCount} warning). NHV=${rep.nhvPerCrewM3} m³/crew; TransHab H2O bonus=+${rep.waterWall.shieldingBonusGcm2} g/cm².`,
      additionalFindings: safetyFindings.slice(0, 4).map((f) => ({
        title: f.title,
        description: f.description,
        severity: f.severity,
        affectedZoneIds: f.affectedZoneIds,
        recommendedSolution: f.recommendedSolution,
        expectedImprovement: f.expectedImprovement,
        reference: f.reference ?? 'NASA HIDH NASA/SP-2010-3407',
      })),
    }),
    metadata: baseMeta,
  });

  // Task 3: Layout Optimization / Targeted Fix Proposal (uses sequentially validated actions above)
  const layoutSummary =
    cleanProposedActions.length > 0 && batchAfterReport.score > rep.score
      ? `Applied ${cleanProposedActions.length} validated action(s) improving Readiness Score from ${rep.score}/100 to ${batchAfterReport.score}/100 (open findings ${rep.criticalCount + rep.warningCount} → ${batchAfterReport.criticalCount + batchAfterReport.warningCount}, A* egress ${batchAfterReport.egress.overallReachable ? `${batchAfterReport.egress.worstCaseDistanceM.toFixed(1)}m` : 'blocked'}).${opt.afterReport.score > batchAfterReport.score ? ` Full Auto-Optimize can further reach ${opt.afterReport.score}/100.` : ''}`
      : cleanProposedActions.length > 0
        ? `Applied ${cleanProposedActions.length} validated geometry refinement(s) maintaining Readiness Score ${batchAfterReport.score}/100 while preserving collision-free separation.${opt.afterReport.score > batchAfterReport.score ? ` Coordinated full-deck Auto-Optimize can reach ${opt.afterReport.score}/100.` : ''}`
        : opt.afterReport.score > rep.score
          ? `Current deck packing requires coordinated multi-module Auto-Optimize to advance from ${rep.score}/100 to ${opt.afterReport.score}/100 without intermediate collisions.`
          : `Layout already well-balanced (${rep.score}/100); crew quarters isolated and emergency A* corridors unobstructed.`;

  rows.push({
    id: `row-${++rowIndexRef.n}`,
    split,
    taskType: 'layout_fix',
    scenarioHash,
    provenance: 'deterministic_engine_synthetic',
    verifiedSources: VERIFIED_SOURCES.slice(0, 6),
    prompt: JSON.stringify({
      task: 'Propose strategic zone moves, deck assignments, or missing safety zones to maximize habitability, acoustic privacy, circulation, multi-deck balance, and NASA-STD-3001 compliance.',
      designerGoal: 'Maximize readiness score, acoustic privacy, storage efficiency, and A* egress.',
      habitatContext: ctx,
    }),
    completion: JSON.stringify({
      strategySummary: layoutSummary,
      reasons: [
        'Isolate noisy Exercise/ECLSS zones ≥5.5m or across decks from Crew Quarters ([V2 6078/6079] NC-40 sleep curve; studio ≤50 dBA heuristic).',
        'Maintain ≥3.0m Hygiene-to-Galley/Medical separation and open ≥1.0m central A* translation spine.',
        'Keep Storage water mass within ≤1.25m of Storm Shelter/Quarters for +g/cm² SPE shielding.',
      ],
      proposedActions: cleanProposedActions,
    }),
    metadata: baseMeta,
  });

  // Task 4: Natural Language Request -> Structured Habitat Spec
  const envWord =
    mission.gravity === '1/6g'
      ? 'Lunar surface'
      : mission.gravity === '3/8g'
        ? 'Martian surface'
        : 'deep-space orbital';
  const hullWord =
    mission.hull.type === 'surface_dome'
      ? 'surface dome'
      : mission.hull.type === 'inflatable'
        ? 'inflatable TransHab-class cylinder'
        : 'rigid cylindrical habitat';
  const focusPhrases = [
    'prioritizing sleep privacy, ≤50 dBA acoustics, and unobstructed emergency egress',
    'emphasizing TransHab water-wall radiation shielding, storage access, and 3.0m hygiene isolation',
    'optimizing crew circulation, medical support readiness, and multi-deck zoning',
    'balancing net habitable volume per crew, CO2 ventilation flow, and circadian lighting separation',
  ];
  const focusPhrase = focusPhrases[rowIndexRef.n % focusPhrases.length];
  const nlPrompt = `Design ${scenario.label} (${envWord} ${hullWord}, ${mission.hull.diameter}m×${mission.hull.length}m) for ${mission.crewSize} astronauts on a ${mission.durationDays}-day mission across ${mission.hull.decks} deck${mission.hull.decks > 1 ? 's' : ''}, ${focusPhrase}.`;

  rows.push({
    id: `row-${++rowIndexRef.n}`,
    split,
    taskType: 'nl_to_spec',
    scenarioHash,
    provenance: 'deterministic_engine_synthetic',
    verifiedSources: [
      'NASA-STD-3001 Vol 2 §8.2',
      'NASA/TM-2015-218564 Minimum Acceptable NHV',
    ],
    prompt: JSON.stringify({ prompt: nlPrompt, clarifications: {} }),
    completion: JSON.stringify({
      needsClarification: false,
      missingFields: [],
      questions: [],
      rationale: `Configured a ${mission.hull.decks}-deck ${mission.hull.type} (${mission.hull.diameter}m × ${mission.hull.length}m) sized for ${mission.crewSize} crew over ${mission.durationDays} days under ${mission.gravity} gravity (NHV target ≥ ${rep.requiredNhvPerCrewM3} m³/crew).`,
      spec: {
        name: mission.name,
        crewSize: mission.crewSize,
        durationDays: mission.durationDays,
        gravity: mission.gravity,
        hullType: mission.hull.type,
        decks: mission.hull.decks,
        diameterM: mission.hull.diameter,
        lengthM: mission.hull.length,
        priorities: ['privacy', 'acoustics', 'storage', 'egress'],
        extraZones: ([] as Exclude<ZoneType, 'custom'>[]),
      },
    }),
    metadata: baseMeta,
  });

  return rows;
}

export function generateHabitatDatasets(outputDir = path.resolve(process.cwd(), 'datasets')) {
  fs.mkdirSync(outputDir, { recursive: true });
  const rawPool = buildScenarioPool();

  // Deduplicate exact (mission + zones) geometries by SHA-256 before train/eval split -> 0 duplicates & 0 leakage
  const uniqueByHash = new Map<string, ScenarioSeed>();
  let duplicatesDropped = 0;
  for (const s of rawPool) {
    const sig = hashObject({
      crew: s.mission.crewSize,
      days: s.mission.durationDays,
      g: s.mission.gravity,
      hull: s.mission.hull,
      zones: s.zones.map((z) => [z.type, z.deck, z.x, z.y, z.width, z.height, z.rotation]),
    });
    if (uniqueByHash.has(sig)) {
      duplicatesDropped++;
      continue;
    }
    uniqueByHash.set(sig, s);
  }

  const allScenarios = Array.from(uniqueByHash.entries());
  // Hold out ~15% of unique scenarios (every 7th scenario) strictly for evaluation (grouped by scenarioHash)
  const trainRows: HabitatDatasetRow[] = [];
  const evalRows: HabitatDatasetRow[] = [];
  const rowIndexRef = { n: 0 };

  allScenarios.forEach(([scenarioHash, scenario], idx) => {
    const isEval = idx % 7 === 6;
    const targetSplit = isEval ? 'eval' : 'train';
    const generated = buildRowsForScenario(scenario, targetSplit, scenarioHash, rowIndexRef);
    if (isEval) evalRows.push(...generated);
    else trainRows.push(...generated);
    if ((idx + 1) % 60 === 0 || idx + 1 === allScenarios.length) {
      console.log(`[Adaption Dataset Generator] Processed ${idx + 1}/${allScenarios.length} scenarios...`);
    }
  });

  // Ensure prompt-level deduplication and zero train/eval overlap
  const promptSeen = new Set<string>();
  const dedupe = (list: HabitatDatasetRow[]) =>
    list.filter((r) => {
      const pKey = `${r.taskType}::${r.prompt}`;
      if (promptSeen.has(pKey)) return false;
      promptSeen.add(pKey);
      return true;
    });

  const cleanTrain = dedupe(trainRows);
  const cleanEval = dedupe(evalRows);

  // Independent verification pass: every action in copilot_qa & layout_fix must pass validateActionBatch (0% invalid)
  let totalActionsChecked = 0;
  let validActions = 0;
  let invalidActions = 0;

  for (const row of [...cleanTrain, ...cleanEval]) {
    if (row.taskType !== 'copilot_qa' && row.taskType !== 'layout_fix') continue;
    const promptObj = JSON.parse(row.prompt);
    const completionObj = JSON.parse(row.completion);
    const rawActions: unknown[] =
      completionObj.recommendedActions ?? completionObj.proposedActions ?? [];
    if (!Array.isArray(rawActions) || rawActions.length === 0) continue;

    const ctx = promptObj?.habitatContext;
    const mCfg = sanitizeMissionConfig({
      ...ctx.mission,
      hull: {
        type: ctx.hull.type,
        diameter: ctx.hull.diameterM,
        length: ctx.hull.lengthM,
        decks: ctx.hull.decks,
        wallThickness: ctx.hull.wallThicknessM,
      },
    });
    const zNodes = (ctx.zones || [])
      .map((z: unknown, i: number) => sanitizeZoneNode(z, mCfg.hull, i))
      .filter((z: ZoneNode | null): z is ZoneNode => z !== null);

    const check = validateActionBatch(mCfg, zNodes, rawActions, 0);
    totalActionsChecked += rawActions.length;
    validActions += check.validatedActions.length;
    invalidActions += check.rejectedActions.length;
  }

  if (invalidActions > 0) {
    throw new Error(
      `[Adaption Dataset Generator] Aborted: detected ${invalidActions}/${totalActionsChecked} invalid ground-truth actions.`
    );
  }

  const pilotTrain = cleanTrain.slice(0, Math.min(100, cleanTrain.length));
  const pilotEval = cleanEval.slice(0, Math.min(20, cleanEval.length));

  const writeJsonl = (filename: string, items: HabitatDatasetRow[]) => {
    const filePath = path.join(outputDir, filename);
    const body = items.map((item) => JSON.stringify(item)).join('\n') + '\n';
    fs.writeFileSync(filePath, body, 'utf8');
    return filePath;
  };

  writeJsonl('pilot_train.jsonl', pilotTrain);
  writeJsonl('pilot_eval.jsonl', pilotEval);
  writeJsonl('sft_train.jsonl', cleanTrain);
  writeJsonl('sft_eval.jsonl', cleanEval);

  // Compute leakage check & stats
  const trainScenarioSet = new Set(cleanTrain.map((r) => r.scenarioHash));
  const evalScenarioSet = new Set(cleanEval.map((r) => r.scenarioHash));
  const overlappingScenarios = Array.from(evalScenarioSet).filter((h) => trainScenarioSet.has(h));

  const countBy = (list: HabitatDatasetRow[], pick: (r: HabitatDatasetRow) => string) => {
    const m: Record<string, number> = {};
    for (const r of list) {
      const k = pick(r);
      m[k] = (m[k] ?? 0) + 1;
    }
    return m;
  };

  const actionValidationSummary = {
    totalActionsChecked,
    validActions,
    invalidActions,
    validityRatePct:
      totalActionsChecked > 0
        ? Number(((validActions / totalActionsChecked) * 100).toFixed(2))
        : 100,
  };

  const report = {
    generatedAtUtc: new Date().toISOString(),
    uniqueScenarios: allScenarios.length,
    duplicatesDropped,
    trainEvalScenarioOverlapCount: overlappingScenarios.length,
    counts: {
      pilotTrain: pilotTrain.length,
      pilotEval: pilotEval.length,
      sftTrain: cleanTrain.length,
      sftEval: cleanEval.length,
      meetsAutoScientistMin1000Rows: cleanTrain.length >= 1000,
    },
    actionValidationSummary,
    distributions: {
      byTaskType: countBy([...cleanTrain, ...cleanEval], (r) => r.taskType),
      byGravity: countBy([...cleanTrain, ...cleanEval], (r) => r.metadata.gravity),
      byHullType: countBy([...cleanTrain, ...cleanEval], (r) => r.metadata.hullType),
      byDecks: countBy([...cleanTrain, ...cleanEval], (r) => `${r.metadata.decks}-deck`),
    },
    verifiedSources: VERIFIED_SOURCES,
    disclaimer:
      'All examples are deterministically labeled synthetic engineering trajectories derived from the local NASA-STD-3001 rule engine, A* egress solver, and Auto-Optimize engine—NOT real NASA flight data or formal certification labels.',
  };

  fs.writeFileSync(
    path.join(outputDir, 'dataset_report.json'),
    JSON.stringify(report, null, 2),
    'utf8'
  );

  return report;
}

const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith('generateDataset.ts');

if (isMain) {
  const report = generateHabitatDatasets();
  console.log('[Adaption Dataset Generator] Completed:');
  console.log(JSON.stringify(report.counts, null, 2));
  console.log('Distributions:', JSON.stringify(report.distributions, null, 2));
  console.log('Action validation summary:', JSON.stringify(report.actionValidationSummary, null, 2));
  console.log('Train/Eval scenario leakage:', report.trainEvalScenarioOverlapCount);
}
