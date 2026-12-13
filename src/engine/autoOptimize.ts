import { EvaluationReport, MissionConfig, ZoneNode, ZoneType } from '../types/habitat';
import {
  clampZoneToHull,
  computeHullMetrics,
  getDistance3D,
  getEdgeDistance2D,
  getHorizontalFootprintOverlapArea,
  getHullBounds,
  getRectOverlapArea,
  getResolvedFootprint,
  getVerticalTransferShaft,
  isRectInsideHull,
  sanitizeMissionConfig,
  snapToGrid,
} from './hullMath';
import {
  estimateBunkCapacity,
  evaluateHabitat,
  HYGIENE_MIN_SEPARATION_M,
  SLEEP_NOISE_LIMIT_DBA,
} from './ruleEngine';
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';

export interface AutoOptimizeOptions {
  synthesizeMissingRequired?: boolean;
  preferredDeck?: number;
}

export interface AutoOptimizeResult {
  zones: ZoneNode[];
  beforeReport: EvaluationReport;
  afterReport: EvaluationReport;
  iterations: number;
  elapsedMs: number;
  improved: boolean;
  addedZonesCount: number;
}

const MAX_OPTIMIZE_MS = 180; // Fast <180ms deterministic convergence budget

function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hasCollisionOrOob(mission: MissionConfig, zones: ZoneNode[]): boolean {
  const { hull } = mission;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (!isRectInsideHull(z.x, z.y, z.width, z.height, hull)) return true;
    for (let j = i + 1; j < zones.length; j++) {
      if (getRectOverlapArea(z, zones[j]) > 0.01) return true;
    }
  }
  return false;
}

/**
 * Fast O(K) incremental energy evaluator for placing `probe` alongside already-placed `placed` zones.
 * Avoids re-evaluating O(K^2) placed-vs-placed pairs and avoids array allocations during grid search.
 */
function computeIncrementalZoneEnergy(
  mission: MissionConfig,
  placed: ZoneNode[],
  probe: ZoneNode
): number {
  const { hull } = mission;
  const { width, depth, deckHeight } = getHullBounds(hull);
  const midY = depth / 2;
  const shaft = hull.decks > 1 ? getVerticalTransferShaft(hull) : null;
  let energy = 0;

  if (!isRectInsideHull(probe.x, probe.y, probe.width, probe.height, hull)) {
    energy += 900;
  }

  if (shaft) {
    const nearX = Math.max(probe.x, Math.min(shaft.x, probe.x + probe.width));
    const nearY = Math.max(probe.y, Math.min(shaft.y, probe.y + probe.height));
    const dShaft = Math.hypot(shaft.x - nearX, shaft.y - nearY);
    if (dShaft < shaft.radiusM + 0.15) {
      energy += (shaft.radiusM + 0.15 - dShaft) * 420 + 260;
    }
  }

  if (mission.gravity === '0g' && probe.rotation !== 0) {
    energy += 18;
  }

  if (probe.type !== 'airlock') {
    const corridorTop = midY - 0.65;
    const corridorBot = midY + 0.65;
    const overlapCorridor = Math.max(
      0,
      Math.min(probe.y + probe.height, corridorBot) - Math.max(probe.y, corridorTop)
    );
    if (overlapCorridor > 0) {
      energy += overlapCorridor * 155;
    }
  } else {
    const distToEnd = Math.min(probe.x, width - (probe.x + probe.width));
    energy += distToEnd * 14;
  }

  const normX = (probe.x + probe.width / 2) / Math.max(1, width);
  if (probe.type === 'crew_quarters') {
    energy += normX * 24;
  } else if (probe.type === 'exercise') {
    energy += (1 - normX) * 28;
  } else if (probe.type === 'eclss') {
    energy += Math.abs(normX - 0.45) * 26;
  }

  const catA = getZoneEffectiveCatalog(probe);
  let minRefugeDistOnDeck = Infinity;
  let hasRefugeOnDeck = false;
  let minEclssDist = Infinity;
  let hasEclss = false;

  for (let i = 0; i < placed.length; i++) {
    const b = placed[i];
    const catB = getZoneEffectiveCatalog(b);

    const overlap = getRectOverlapArea(probe, b);
    if (overlap > 0.001) {
      energy += 800 + overlap * 400;
    }

    const dist = getDistance3D(probe, b, deckHeight);

    const checkAcoustic = (src: ZoneNode, tgt: ZoneNode, srcDba: number) => {
      const dEff = Math.max(0.8, dist + 0.5);
      const atten = src.deck !== tgt.deck ? 14 : dist >= 0.75 ? 8 : 3;
      const rec = srcDba - 20 * Math.log10(dEff) - atten;
      if (rec > SLEEP_NOISE_LIMIT_DBA) {
        energy += (rec - SLEEP_NOISE_LIMIT_DBA) * 32 + 95;
      }
      if (
        Math.abs(src.deck - tgt.deck) === 1 &&
        (src.type === 'exercise' || src.type === 'eclss' || (src.type === 'custom' && srcDba >= 62))
      ) {
        const vertOverlap = getHorizontalFootprintOverlapArea(src, tgt);
        if (vertOverlap > 0.15) {
          energy += vertOverlap * 95 + 140;
        }
      }
    };
    if (catA.noiseEmitDba >= 60 && catB.isQuietZone) checkAcoustic(probe, b, catA.noiseEmitDba);
    if (catB.noiseEmitDba >= 60 && catA.isQuietZone) checkAcoustic(b, probe, catB.noiseEmitDba);

    const checkContam = (hyg: ZoneNode, sens: ZoneNode) => {
      const effDist = hyg.deck !== sens.deck ? Math.max(dist, 3.5) : dist;
      if (effDist < HYGIENE_MIN_SEPARATION_M) {
        const weight = sens.type === 'galley' ? 130 : 70;
        energy += (HYGIENE_MIN_SEPARATION_M - effDist) * weight + 100;
      }
    };
    if (catA.isContaminationSource && catB.isContaminationSensitive) checkContam(probe, b);
    if (catB.isContaminationSource && catA.isContaminationSensitive) checkContam(b, probe);

    if (probe.deck === b.deck) {
      const isLightSpill =
        (probe.type === 'crew_quarters' && (b.type === 'galley' || b.type === 'medical')) ||
        (b.type === 'crew_quarters' && (probe.type === 'galley' || probe.type === 'medical'));
      if (isLightSpill && dist < 1.35) {
        energy += (1.35 - dist) * 55 + 35;
      }
    }

    if (
      probe.type === 'storage' &&
      b.deck === probe.deck &&
      (b.type === 'storm_shelter' || b.type === 'crew_quarters')
    ) {
      hasRefugeOnDeck = true;
      const edgeD = getEdgeDistance2D(probe, b);
      if (edgeD < minRefugeDistOnDeck) minRefugeDistOnDeck = edgeD;
    } else if (
      (probe.type === 'storm_shelter' || probe.type === 'crew_quarters') &&
      b.deck === probe.deck &&
      b.type === 'storage'
    ) {
      const edgeD = getEdgeDistance2D(probe, b);
      if (edgeD <= 1.0) energy -= 12;
    }

    if (probe.type === 'crew_quarters' && b.type === 'eclss') {
      hasEclss = true;
      if (dist < minEclssDist) minEclssDist = dist;
    } else if (probe.type === 'eclss' && b.type === 'crew_quarters') {
      if (dist > 6.5) energy += (dist - 6.5) * 24;
    }
  }

  if (probe.type === 'storage' && hasRefugeOnDeck) {
    if (minRefugeDistOnDeck > 1.0) {
      energy += Math.min(6, minRefugeDistOnDeck - 1.0) * 8;
    } else {
      energy -= 12;
    }
  }

  if (probe.type === 'crew_quarters' && hasEclss && minEclssDist > 6.5) {
    energy += (minEclssDist - 6.5) * 24;
  }

  return energy;
}

/**
 * Full surrogate energy function incorporating NHV geometry, central corridor clearance,
 * acoustic attenuation, hygiene separation, 0g orientation alignment, circadian light-spill,
 * IMV CO2 ventilation proximity, and TransHab water-wall shielding attraction.
 */
function computeLayoutEnergy(mission: MissionConfig, zones: ZoneNode[]): number {
  const { hull } = mission;
  const { width, depth, deckHeight } = getHullBounds(hull);
  const midY = depth / 2;
  const shaft = hull.decks > 1 ? getVerticalTransferShaft(hull) : null;
  let energy = 0;

  const sleepZones: ZoneNode[] = [];
  const shelterZones: ZoneNode[] = [];
  const eclssZones: ZoneNode[] = [];

  for (const z of zones) {
    if (!isRectInsideHull(z.x, z.y, z.width, z.height, hull)) {
      energy += 900;
    }
    if (z.type === 'crew_quarters') sleepZones.push(z);
    if (z.type === 'storm_shelter') shelterZones.push(z);
    if (z.type === 'eclss') eclssZones.push(z);

    // Keep vertical inter-deck transfer hatch unobstructed across Decks 1..3
    if (shaft) {
      const nearX = Math.max(z.x, Math.min(shaft.x, z.x + z.width));
      const nearY = Math.max(z.y, Math.min(shaft.y, z.y + z.height));
      const dShaft = Math.hypot(shaft.x - nearX, shaft.y - nearY);
      if (dShaft < shaft.radiusM + 0.15) {
        energy += (shaft.radiusM + 0.15 - dShaft) * 420 + 260;
      }
    }

    // 0g local-vertical alignment preference (NASA-STD-3001 [V2 8011])
    if (mission.gravity === '0g' && z.rotation !== 0) {
      energy += 18;
    }

    // Preserve clear >=1.25m central spine corridor along midY (except airlock at endcap)
    if (z.type !== 'airlock') {
      const corridorTop = midY - 0.65;
      const corridorBot = midY + 0.65;
      const overlapCorridor = Math.max(
        0,
        Math.min(z.y + z.height, corridorBot) - Math.max(z.y, corridorTop)
      );
      if (overlapCorridor > 0) {
        energy += overlapCorridor * 155;
      }
    } else {
      const distToEnd = Math.min(z.x, width - (z.x + z.width));
      energy += distToEnd * 14;
    }

    // Axial zoning: Quiet Crew Quarters on port end -> Storage/Shelter/ECLSS mid -> Galley/Med -> Exercise/Hygiene starboard
    const normX = (z.x + z.width / 2) / Math.max(1, width);
    if (z.type === 'crew_quarters') {
      energy += normX * 24;
    } else if (z.type === 'exercise') {
      energy += (1 - normX) * 28;
    } else if (z.type === 'eclss') {
      // Mid-hull (~45% X) so it's >=2.5m from Sleep (<50 dBA) AND <=7.0m for IMV CO2 airflow!
      energy += Math.abs(normX - 0.45) * 26;
    }
  }

  for (let i = 0; i < zones.length; i++) {
    const a = zones[i];
    const catA = getZoneEffectiveCatalog(a);
    for (let j = i + 1; j < zones.length; j++) {
      const b = zones[j];
      const catB = getZoneEffectiveCatalog(b);

      const overlap = getRectOverlapArea(a, b);
      if (overlap > 0.001) {
        energy += 800 + overlap * 400;
      }

      const dist = getDistance3D(a, b, deckHeight);

      // Acoustic check + Inter-Deck vertical vibration overlap check
      const checkAcoustic = (src: ZoneNode, tgt: ZoneNode, srcDba: number) => {
        const dEff = Math.max(0.8, dist + 0.5);
        const atten = src.deck !== tgt.deck ? 14 : dist >= 0.75 ? 8 : 3;
        const rec = srcDba - 20 * Math.log10(dEff) - atten;
        if (rec > SLEEP_NOISE_LIMIT_DBA) {
          energy += (rec - SLEEP_NOISE_LIMIT_DBA) * 32 + 95;
        }
        if (
          Math.abs(src.deck - tgt.deck) === 1 &&
          (src.type === 'exercise' || src.type === 'eclss' || (src.type === 'custom' && srcDba >= 62))
        ) {
          const vertOverlap = getHorizontalFootprintOverlapArea(src, tgt);
          if (vertOverlap > 0.15) {
            energy += vertOverlap * 95 + 140;
          }
        }
      };
      if (catA.noiseEmitDba >= 60 && catB.isQuietZone) checkAcoustic(a, b, catA.noiseEmitDba);
      if (catB.noiseEmitDba >= 60 && catA.isQuietZone) checkAcoustic(b, a, catB.noiseEmitDba);

      // Hygiene-to-Galley / Medical contamination check
      const checkContam = (hyg: ZoneNode, sens: ZoneNode) => {
        const effDist = hyg.deck !== sens.deck ? Math.max(dist, 3.5) : dist;
        if (effDist < HYGIENE_MIN_SEPARATION_M) {
          const weight = sens.type === 'galley' ? 130 : 70;
          energy += (HYGIENE_MIN_SEPARATION_M - effDist) * weight + 100;
        }
      };
      if (catA.isContaminationSource && catB.isContaminationSensitive) checkContam(a, b);
      if (catB.isContaminationSource && catA.isContaminationSensitive) checkContam(b, a);

      // Circadian light-spill check (Sleep vs Galley/Medical < 1.25m on same deck)
      if (a.deck === b.deck) {
        const isLightSpill =
          (a.type === 'crew_quarters' && (b.type === 'galley' || b.type === 'medical')) ||
          (b.type === 'crew_quarters' && (a.type === 'galley' || a.type === 'medical'));
        if (isLightSpill && dist < 1.35) {
          energy += (1.35 - dist) * 55 + 35;
        }
      }
    }
  }

  // TransHab Water-Wall attraction: encourage Storage adjacent (<=1.0m) to Sleep or Storm Shelter
  const refugeZones = [...shelterZones, ...sleepZones];
  for (const sto of zones.filter((z) => z.type === 'storage')) {
    const sameDeckRefuge = refugeZones.filter((r) => r.deck === sto.deck);
    if (sameDeckRefuge.length > 0) {
      const minD = Math.min(...sameDeckRefuge.map((r) => getEdgeDistance2D(sto, r)));
      if (minD > 1.0) {
        energy += Math.min(6, minD - 1.0) * 8;
      } else {
        energy -= 12; // Bonus!
      }
    }
  }

  // IMV CO2 airflow: ensure Crew Quarters are within 6.5m of ECLSS
  if (eclssZones.length > 0) {
    for (const slp of sleepZones) {
      const minEclssDist = Math.min(
        ...eclssZones.map((e) => getDistance3D(slp, e, deckHeight))
      );
      if (minEclssDist > 6.5) {
        energy += (minEclssDist - 6.5) * 24;
      }
    }
  }

  return energy;
}

function findBestPoseForProbeOnDeck(
  mission: MissionConfig,
  placed: ZoneNode[],
  z: ZoneNode,
  d: number,
  fineFallback = true
): ZoneNode | null {
  const { hull } = mission;
  const { width, depth, wall } = getHullBounds(hull);
  const midY = depth / 2;
  const preset = hull.footprintPreset ?? 'legacy_hull';
  const resolved = getResolvedFootprint(hull);
  const uBounds = resolved.usableBounds;
  const startX = preset === 'legacy_hull' ? snapToGrid(wall + 0.25) : snapToGrid(uBounds.minX);
  const endX = preset === 'legacy_hull' ? width - wall : uBounds.maxX;
  const startY = preset === 'legacy_hull' ? snapToGrid(wall + 0.25) : snapToGrid(uBounds.minY);
  const endY = preset === 'legacy_hull' ? depth - wall : uBounds.maxY;
  const xStep = uBounds.width > 22 ? 0.5 : 0.25;
  const deckPeers = placed.filter((p) => p.deck === d);

  if (z.type === 'airlock') {
    const ax = snapToGrid(endX - z.width - (preset === 'legacy_hull' ? 0.25 : 0));
    const ay = snapToGrid(midY - z.height / 2);
    const airProbe: ZoneNode = { ...z, deck: d, x: ax, y: ay };
    if (
      isRectInsideHull(airProbe.x, airProbe.y, airProbe.width, airProbe.height, hull) &&
      deckPeers.every((p) => getRectOverlapArea(airProbe, p) <= 0.01)
    ) {
      return airProbe;
    }
  }

  const searchGrid = (w: number, h: number, rot: 0 | 90 | 180 | 270, yStep: number): ZoneNode | null => {
    let bestPose: ZoneNode | null = null;
    let bestScore = Infinity;

    const yCandidates: number[] = [
      startY,
      snapToGrid(endY - h - (preset === 'legacy_hull' ? 0.25 : 0)),
    ];
    for (let gy = startY; gy <= endY - h + 0.01; gy += yStep) {
      const sy = snapToGrid(gy);
      if (!yCandidates.includes(sy)) yCandidates.push(sy);
    }

    for (const sy of yCandidates) {
      for (let tx = startX; tx <= endX - w + 0.01; tx += xStep) {
        const sx = snapToGrid(tx);
        if (!isRectInsideHull(sx, sy, w, h, hull)) continue;
        const probe: ZoneNode = { ...z, deck: d, x: sx, y: sy, width: w, height: h, rotation: rot };
        if (deckPeers.some((p) => getRectOverlapArea(probe, p) > 0.01)) continue;

        let e = computeIncrementalZoneEnergy(mission, placed, probe);
        if (depth >= 7 && z.type === 'crew_quarters') {
          const corridorEdge = sy + h / 2 < midY ? midY - 0.65 : midY + 0.65;
          const doorEdge = sy + h / 2 < midY ? sy + h : sy;
          e += Math.abs(corridorEdge - doorEdge) * 35;
        }
        if (e < bestScore) {
          bestScore = e;
          bestPose = probe;
        }
      }
    }
    return bestPose;
  };

  const coarse = searchGrid(z.width, z.height, z.rotation, 0.5);
  if (coarse) return coarse;

  if (!fineFallback) return null;

  const fine = searchGrid(z.width, z.height, z.rotation, 0.25);
  if (fine) return fine;

  // In partial-g (or non-square modules that couldn't fit unrotated), try rotated footprint
  if (Math.abs(z.width - z.height) > 0.05 && mission.gravity !== '0g') {
    const nextRot = (((z.rotation + 90) % 360) as 0 | 90 | 180 | 270);
    return searchGrid(z.height, z.width, nextRot, 0.25);
  }

  return null;
}

/**
 * Constructive collision-free layout builder across all available hull decks.
 * Two-pass multi-deck placement:
 *  - Pass 1 places every movable room strictly on its assigned `z.deck` so rooms on
 *    Deck 1, Deck 2, and Deck 3 are never wiped or flattened onto Deck 1.
 *  - Pass 2 only runs for overflow rooms if a single deck physically ran out of floor space,
 *    spilling excess rooms cleanly onto open active decks (`0 .. hull.decks - 1`).
 */
export function buildStructuredCandidate(
  rawMission: MissionConfig,
  originalZones: ZoneNode[]
): ZoneNode[] {
  const mission = sanitizeMissionConfig(rawMission);
  const { hull } = mission;

  const cloned: ZoneNode[] = originalZones.map((z) => {
    // Normalize 90/270 rotated zones back to 0° in 0g to eliminate local-vertical mismatch
    if (!z.locked && mission.gravity === '0g' && (z.rotation === 90 || z.rotation === 270)) {
      return clampZoneToHull(
        { ...z, width: z.height, height: z.width, rotation: 0 },
        hull,
        { allowShrink: false, respectLocked: true }
      );
    }
    if (z.locked) return { ...z };
    return clampZoneToHull({ ...z }, hull, { allowShrink: false, respectLocked: true });
  });

  const xOrder: Record<string, number> = {
    airlock: 0,
    crew_quarters: 1,
    storage: 2,
    storm_shelter: 3,
    eclss: 4,
    medical: 5,
    work: 6,
    galley: 7,
    exercise: 8,
    hygiene: 9,
  };

  const locked = cloned.filter((z) => z.locked);
  const movable = cloned.filter((z) => !z.locked);

  const placed: ZoneNode[] = [...locked];
  const overflow: ZoneNode[] = [];

  // Pass 1: Place every deck's own rooms on their assigned deck FIRST (Deck 1, Deck 2, Deck 3)
  for (let d = 0; d < hull.decks; d++) {
    const deckMovable = movable
      .filter((z) => z.deck === d)
      .sort((a, b) => (xOrder[a.type] ?? 5) - (xOrder[b.type] ?? 5));

    for (const z of deckMovable) {
      const nativePose = findBestPoseForProbeOnDeck(mission, placed, z, d);
      if (nativePose) {
        Object.assign(z, nativePose);
        placed.push(z);
      } else {
        overflow.push(z);
      }
    }
  }

  // Pass 2: Only if a deck physically overflowed, spill excess rooms onto least-loaded open deck
  for (const z of overflow) {
    const otherDecks: number[] = [];
    for (let d = 0; d < hull.decks; d++) {
      if (d !== z.deck) otherDecks.push(d);
    }
    otherDecks.sort(
      (a, b) =>
        placed.filter((p) => p.deck === a).length - placed.filter((p) => p.deck === b).length
    );

    let spilled: ZoneNode | null = null;
    for (const d of otherDecks) {
      spilled = findBestPoseForProbeOnDeck(mission, placed, z, d);
      if (spilled) break;
    }
    if (spilled) {
      Object.assign(z, spilled);
    }
    placed.push(z);
  }

  return cloned;
}

/**
 * Synthesizes missing mission-critical habitat zones (Airlock, Sleep bunks for crewSize,
 * Storm Shelter, ECLSS, Hygiene bays, Galley, Exercise >30d, Medical >=60d, plus Storage/Work
 * when building from an empty canvas) inside the current hull without violating active budget caps.
 */
function synthesizeMissingRequiredZones(
  mission: MissionConfig,
  initialZones: ZoneNode[],
  preferredDeck = 0
): { zones: ZoneNode[]; addedCount: number } {
  const startedEmpty = initialZones.length === 0;
  let working = initialZones.map((z) => ({ ...z }));

  // Check what required modules are missing
  const missingQueue: ZoneType[] = [];
  if (working.every((z) => z.type !== 'airlock')) {
    missingQueue.push('airlock');
  }

  let currentBunks = working
    .filter((z) => z.type === 'crew_quarters')
    .reduce((acc, z) => acc + estimateBunkCapacity(z), 0);
  const missingBunks = Math.max(0, mission.crewSize - currentBunks);
  const quartersToAdd = Math.ceil(missingBunks / 2);
  for (let i = 0; i < quartersToAdd; i++) {
    missingQueue.push('crew_quarters');
  }

  if (working.every((z) => z.type !== 'storm_shelter')) {
    missingQueue.push('storm_shelter');
  }
  if (working.every((z) => z.type !== 'eclss')) {
    missingQueue.push('eclss');
  }

  const requiredHygiene = Math.max(1, Math.ceil(mission.crewSize / 4));
  const currentHygiene = working.filter((z) => z.type === 'hygiene').length;
  for (let i = currentHygiene; i < requiredHygiene; i++) {
    missingQueue.push('hygiene');
  }

  if (working.every((z) => z.type !== 'galley')) {
    missingQueue.push('galley');
  }
  if (mission.durationDays > 30 && working.every((z) => z.type !== 'exercise')) {
    missingQueue.push('exercise');
  }
  if (mission.durationDays >= 60 && working.every((z) => z.type !== 'medical')) {
    missingQueue.push('medical');
  }

  if (startedEmpty) {
    missingQueue.push('storage');
    missingQueue.push('work');
  }

  if (missingQueue.length === 0) {
    return { zones: working, addedCount: 0 };
  }

  // Pack existing zones cleanly first so open floor area is available for missing modules
  if (working.length > 0) {
    const packed = buildStructuredCandidate(mission, working);
    if (!hasCollisionOrOob(mission, packed)) {
      working = packed;
    }
  }

  const totalDecks = Math.max(1, mission.hull.decks);
  const safePrefDeck = Math.max(0, Math.min(totalDecks - 1, preferredDeck));
  const cap = mission.materials?.targetBudgetM;
  let addedCount = 0;
  let seq = 1;

  for (const type of missingQueue) {
    if (type === 'crew_quarters' && currentBunks >= mission.crewSize) {
      continue;
    }

    const cat = ZONE_CATALOG[type];
    if (!cat) continue;

    // Candidate footprints: default size first, then compact valid sizes if hull floor is tight
    const sizeCandidates: Array<[number, number]> = [[cat.defaultWidth, cat.defaultHeight]];
    if (type === 'crew_quarters') {
      // 2.0 x 2.0 or 2.5 x 1.5 still yields 2 bunks (>= 3.70 m^2); minWidth x minHeight yields 1 bunk
      sizeCandidates.unshift([2.5, 1.5], [2.0, 2.0]);
      sizeCandidates.push([cat.minWidth, cat.minHeight]);
    } else if (cat.minWidth < cat.defaultWidth || cat.minHeight < cat.defaultHeight) {
      sizeCandidates.push([cat.minWidth, cat.minHeight]);
    }

    // Order decks: least-populated decks (with preferredDeck tie-break) so multi-deck hulls stay balanced
    const deckOrder = Array.from({ length: totalDecks }, (_, idx) => idx).sort((a, b) => {
      const loadA = working
        .filter((z) => z.deck === a)
        .reduce((acc, z) => acc + z.width * z.height, 0);
      const loadB = working
        .filter((z) => z.deck === b)
        .reduce((acc, z) => acc + z.width * z.height, 0);
      if (Math.abs(loadA - loadB) > 2.5) return loadA - loadB;
      if (a === safePrefDeck) return -1;
      if (b === safePrefDeck) return 1;
      return a - b;
    });

    while (working.some((zone) => zone.id === `${type}-auto-${seq}`)) seq++;
    const sameTypeCount = working.filter((z) => z.type === type).length + 1;
    let placedCandidate: ZoneNode | null = null;

    for (const [w, h] of sizeCandidates) {
      const probeTemplate: ZoneNode = {
        id: `${type}-auto-${seq}`,
        type,
        label: sameTypeCount > 1 ? `${cat.label} #${sameTypeCount}` : cat.label,
        deck: deckOrder[0],
        x: 0,
        y: 0,
        width: w,
        height: h,
        zHeight: cat.defaultZHeight,
        rotation: 0,
      };

      for (const d of deckOrder) {
        const pose = findBestPoseForProbeOnDeck(mission, working, probeTemplate, d, true);
        if (pose) {
          placedCandidate = pose;
          break;
        }
      }
      if (placedCandidate) break;
    }

    if (!placedCandidate) continue;

    // Respect active budget cap if configured
    if (cap !== undefined) {
      const nextCost = computeHullMetrics(mission, [...working, placedCandidate]).costBreakdown;
      if (nextCost.withinBudget === false) {
        continue;
      }
    }

    seq++;
    working.push(placedCandidate);
    addedCount++;

    if (type === 'crew_quarters') {
      currentBunks += estimateBunkCapacity(placedCandidate);
      // If a compact 1-bunk quarters was placed and we still need more bunks, queue one more attempt
      if (currentBunks < mission.crewSize && missingQueue.filter((t) => t === 'crew_quarters').length < mission.crewSize) {
        missingQueue.push('crew_quarters');
      }
    }
  }

  return { zones: working, addedCount };
}

/**
 * Constraint-Guided Simulated Annealing + Heuristic Placement Optimizer.
 * Converges deterministically in <180ms and strictly preserves best-seen Modeled Layout Score.
 */
export function autoOptimizeLayout(
  rawMission: MissionConfig,
  zones: ZoneNode[],
  seed = 42,
  options?: AutoOptimizeOptions
): AutoOptimizeResult {
  const startClock = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const mission = sanitizeMissionConfig(rawMission);
  const beforeReport = evaluateHabitat(mission, zones);

  let sourceZones = zones;
  let addedZonesCount = 0;

  if (options?.synthesizeMissingRequired) {
    const synth = synthesizeMissingRequiredZones(
      mission,
      zones,
      options.preferredDeck ?? 0
    );
    if (synth.addedCount > 0) {
      sourceZones = synth.zones;
      addedZonesCount = synth.addedCount;
    }
  }

  if (sourceZones.length === 0) {
    return {
      zones: [],
      beforeReport,
      afterReport: beforeReport,
      iterations: 0,
      elapsedMs: 0,
      improved: false,
      addedZonesCount: 0,
    };
  }

  const { hull } = mission;
  const rng = createRng(seed);

  const clampedStart = sourceZones.map((z) =>
    z.locked ? { ...z } : clampZoneToHull({ ...z }, hull, { allowShrink: false, respectLocked: true })
  );
  const structuredSeed = buildStructuredCandidate(mission, clampedStart);

  const candidates: ZoneNode[][] = hasCollisionOrOob(mission, clampedStart)
    ? [structuredSeed]
    : [structuredSeed, clampedStart];

  // If hull has multiple decks AND upper decks are completely empty while Deck 1 is crowded,
  // also explore a clean multi-deck balanced seed (never touching layouts where user placed rooms on Deck 2/3)
  const hasUpperDeckZones = clampedStart.some((z) => z.deck > 0);
  if (hull.decks > 1 && !hasUpperDeckZones && clampedStart.length >= 6) {
    const balancedInput = clampedStart.map((z) => {
      if (z.locked) return { ...z };
      if (z.type === 'exercise' || z.type === 'hygiene') {
        return { ...z, deck: hull.decks - 1 };
      }
      if (z.type === 'galley' || z.type === 'medical') {
        return { ...z, deck: Math.min(1, hull.decks - 1) };
      }
      return { ...z };
    });
    candidates.push(buildStructuredCandidate(mission, balancedInput));
  }

  let bestZones = sourceZones.map((z) => ({ ...z }));
  let bestReport = addedZonesCount > 0 ? evaluateHabitat(mission, sourceZones) : beforeReport;
  let bestInvalid = !bestReport.geometryValid || hasCollisionOrOob(mission, sourceZones);
  let totalIterations = 0;

  // Never regress below the original layout if synthesized modules somehow hurt
  if (
    addedZonesCount > 0 &&
    bestInvalid &&
    beforeReport.geometryValid &&
    !hasCollisionOrOob(mission, zones)
  ) {
    bestZones = zones.map((z) => ({ ...z }));
    bestReport = beforeReport;
    bestInvalid = false;
  }

  const isBetterReport = (
    candZones: ZoneNode[],
    cand: EvaluationReport,
    ref: EvaluationReport,
    refInvalid: boolean
  ): boolean => {
    const candInvalid = !cand.geometryValid || hasCollisionOrOob(mission, candZones);
    // Higher score CANNOT override invalid geometry or collisions
    if (candInvalid && !refInvalid) return false;
    if (ref.costBreakdown.withinBudget === true && cand.costBreakdown.withinBudget === false) return false;
    if (!candInvalid && refInvalid) return true;
    // Higher score CANNOT break previously reachable emergency egress
    if (ref.egress.overallReachable && !cand.egress.overallReachable) return false;
    if (cand.egress.overallReachable && !ref.egress.overallReachable) return true;
    if (cand.score !== ref.score) return cand.score > ref.score;
    if (cand.criticalCount !== ref.criticalCount) return cand.criticalCount < ref.criticalCount;
    if (cand.warningCount !== ref.warningCount) return cand.warningCount < ref.warningCount;
    return cand.waterWall.shieldingBonusGcm2 > ref.waterWall.shieldingBonusGcm2;
  };

  // Immediately check structured seed
  const seedRep = evaluateHabitat(mission, structuredSeed);
  if (isBetterReport(structuredSeed, seedRep, bestReport, bestInvalid)) {
    bestReport = seedRep;
    bestZones = structuredSeed.map((z) => ({ ...z }));
    bestInvalid = !seedRep.geometryValid || hasCollisionOrOob(mission, structuredSeed);
  }

  for (const startCandidate of candidates) {
    let current = startCandidate.map((z) => ({ ...z }));
    let currentEnergy = computeLayoutEnergy(mission, current);

    let localBest = current.map((z) => ({ ...z }));
    let localBestEnergy = currentEnergy;

    const iterations = 550;
    let temp = 110;
    const cooling = 0.992;

    const movableIndices = current
      .map((z, idx) => (z.locked ? -1 : idx))
      .filter((idx) => idx >= 0);

    if (movableIndices.length > 0) {
      for (let iter = 0; iter < iterations; iter++) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (now - startClock >= MAX_OPTIMIZE_MS) break;

        totalIterations++;
        const pick = movableIndices[Math.floor(rng() * movableIndices.length)];
        const z = current[pick];
        const prev = { ...z };

        const moveRoll = rng();
        if (moveRoll < 0.75) {
          const radius = temp > 30 ? 3.25 : 1.25;
          const dx = snapToGrid((rng() * 2 - 1) * radius);
          const dy = snapToGrid((rng() * 2 - 1) * radius);
          const moved = clampZoneToHull({ ...z, x: z.x + dx, y: z.y + dy }, hull, {
            allowShrink: false,
            respectLocked: true,
          });

          const collides =
            !isRectInsideHull(moved.x, moved.y, moved.width, moved.height, hull) ||
            current.some((other, idx) => idx !== pick && getRectOverlapArea(moved, other) > 0.01);

          if (collides) {
            temp *= cooling;
            continue;
          }
          current[pick] = moved;
        } else if (moveRoll < 0.92 && movableIndices.length >= 2) {
          const pick2 = movableIndices[Math.floor(rng() * movableIndices.length)];
          if (pick2 !== pick && current[pick2].deck === z.deck) {
            const z2 = current[pick2];
            const prev2 = { ...z2 };
            current[pick] = clampZoneToHull({ ...z, x: prev2.x, y: prev2.y }, hull, {
              allowShrink: false,
              respectLocked: true,
            });
            current[pick2] = clampZoneToHull({ ...z2, x: prev.x, y: prev.y }, hull, {
              allowShrink: false,
              respectLocked: true,
            });

            if (hasCollisionOrOob(mission, current)) {
              current[pick] = prev;
              current[pick2] = prev2;
              temp *= cooling;
              continue;
            }

            const newEnergy = computeLayoutEnergy(mission, current);
            const delta = newEnergy - currentEnergy;
            if (delta < 0 || rng() < Math.exp(-delta / Math.max(0.5, temp))) {
              currentEnergy = newEnergy;
              if (currentEnergy < localBestEnergy) {
                localBestEnergy = currentEnergy;
                localBest = current.map((item) => ({ ...item }));
              }
            } else {
              current[pick] = prev;
              current[pick2] = prev2;
            }
            temp *= cooling;
            continue;
          }
        } else if (mission.gravity !== '0g' || z.rotation !== 0) {
          // Explore 90 deg rotations in partial-g, or align skewed modules back to 0 deg in 0g
          const swapDims =
            mission.gravity === '0g' ? z.rotation === 90 || z.rotation === 270 : true;
          const rotated = clampZoneToHull(
            {
              ...z,
              width: swapDims ? z.height : z.width,
              height: swapDims ? z.width : z.height,
              rotation:
                mission.gravity === '0g'
                  ? 0
                  : (((z.rotation + 90) % 360) as 0 | 90 | 180 | 270),
            },
            hull,
            { allowShrink: false, respectLocked: true }
          );
          const collides =
            !isRectInsideHull(rotated.x, rotated.y, rotated.width, rotated.height, hull) ||
            current.some((other, idx) => idx !== pick && getRectOverlapArea(rotated, other) > 0.01);
          if (collides) {
            temp *= cooling;
            continue;
          }
          current[pick] = rotated;
        }

        const newEnergy = computeLayoutEnergy(mission, current);
        const delta = newEnergy - currentEnergy;

        if (delta < 0 || rng() < Math.exp(-delta / Math.max(0.5, temp))) {
          currentEnergy = newEnergy;
          if (currentEnergy < localBestEnergy) {
            localBestEnergy = currentEnergy;
            localBest = current.map((item) => ({ ...item }));
          }
        } else {
          current[pick] = prev;
        }

        temp *= cooling;
      }
    }

    const rep = evaluateHabitat(mission, localBest);
    if (isBetterReport(localBest, rep, bestReport, bestInvalid)) {
      bestReport = rep;
      bestZones = localBest.map((z) => ({ ...z }));
      bestInvalid = !rep.geometryValid || hasCollisionOrOob(mission, localBest);
    }
  }

  const finalAddedCount = Math.max(0, bestZones.length - zones.length);
  const elapsedMs = Number(
    ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startClock).toFixed(2)
  );

  return {
    zones: bestZones,
    beforeReport,
    afterReport: bestReport,
    iterations: totalIterations,
    elapsedMs,
    improved:
      finalAddedCount > 0 ||
      bestReport.score > beforeReport.score ||
      bestReport.criticalCount < beforeReport.criticalCount ||
      bestReport.warningCount < beforeReport.warningCount,
    addedZonesCount: finalAddedCount,
  };
}
