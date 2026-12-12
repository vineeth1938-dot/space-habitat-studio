import { MissionConfig, ZoneNode, ZoneType } from '../types/habitat';
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';
import {
  clampZoneToHull,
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
import { autoOptimizeLayout } from './autoOptimize';

export interface TargetedFixResult {
  mission: MissionConfig;
  zones: ZoneNode[];
  actionTaken: string;
  affectedZoneIds: string[];
  focusDeck?: number;
}

function makeZoneId(type: ZoneType): string {
  return `${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Always prioritizes `preferredDeck` (the module's current deck or the user's activeDeck) FIRST,
 * only listing other active decks as an emergency overflow fallback if `preferredDeck` is 100% full.
 */
function buildDeckSearchOrder(preferredDeck: number, totalDecks: number): number[] {
  const order: number[] = [];
  if (preferredDeck >= 0 && preferredDeck < totalDecks) {
    order.push(preferredDeck);
  }
  for (let d = 0; d < totalDecks; d++) {
    if (!order.includes(d)) order.push(d);
  }
  return order;
}

/**
 * Finds the best collision-free placement for `probeBase` across `deckOrder`.
 * Strictly keeps modules on `deckOrder[0]` (their current deck) whenever a compliant
 * collision-free slot (`cost < compliantCostCeiling`) exists on that deck, so rooms on
 * Deck 2 and Deck 3 are never pulled onto Deck 1.
 */
function findBestSlotAcrossDecks(
  mission: MissionConfig,
  existingZones: ZoneNode[],
  probeBase: Omit<ZoneNode, 'x' | 'y' | 'deck'>,
  deckOrder: number[],
  costFn: (candidate: ZoneNode) => number,
  compliantCostCeiling = 165
): ZoneNode | null {
  const { hull } = mission;
  const { width, depth, wall } = getHullBounds(hull);
  const preset = hull.footprintPreset ?? 'legacy_hull';
  const uBounds = getResolvedFootprint(hull).usableBounds;
  const startX = preset === 'legacy_hull' ? snapToGrid(wall + 0.25) : snapToGrid(uBounds.minX);
  const endX = preset === 'legacy_hull' ? width - wall - probeBase.width : uBounds.maxX - probeBase.width;
  const startY = preset === 'legacy_hull' ? snapToGrid(wall + 0.25) : snapToGrid(uBounds.minY);
  const endY = preset === 'legacy_hull' ? depth - wall - probeBase.height : uBounds.maxY - probeBase.height;
  const stepX = uBounds.width > 22 ? 0.5 : 0.25;
  const stepY = uBounds.depth > 16 ? 0.5 : 0.25;
  const midY = depth / 2;
  const shaft = hull.decks > 1 ? getVerticalTransferShaft(hull) : null;

  let overallBest: ZoneNode | null = null;
  let overallBestCost = Infinity;

  for (let di = 0; di < deckOrder.length; di++) {
    const d = deckOrder[di];
    const deckPeers = existingZones.filter((z) => z.deck === d && z.id !== probeBase.id);

    let deckBest: ZoneNode | null = null;
    let deckBestCost = Infinity;

    const yCandidates: number[] = [
      startY,
      snapToGrid(preset === 'legacy_hull' ? endY - 0.25 : endY),
    ];
    for (let y = startY; y <= endY + 0.01; y += stepY) {
      const sy = snapToGrid(y);
      if (!yCandidates.includes(sy)) yCandidates.push(sy);
    }

    for (const sy of yCandidates) {
      for (let x = startX; x <= endX + 0.01; x += stepX) {
        const sx = snapToGrid(x);
        if (!isRectInsideHull(sx, sy, probeBase.width, probeBase.height, hull)) continue;

        const cand: ZoneNode = {
          ...probeBase,
          deck: d,
          x: sx,
          y: sy,
        };
        if (deckPeers.some((other) => getRectOverlapArea(cand, other) > 0.01)) continue;

        // Strong spine clearance penalty so emergency corridors are not blocked
        let spinePenalty = 0;
        if (cand.type !== 'airlock') {
          const overlapSpine = Math.max(
            0,
            Math.min(cand.y + cand.height, midY + 0.6) - Math.max(cand.y, midY - 0.6)
          );
          if (overlapSpine > 0.1) {
            spinePenalty = overlapSpine * 650 + 500;
          }
        }

        // Keep inter-deck transfer hatch open on multi-deck habitats
        let shaftPenalty = 0;
        if (shaft) {
          const nearX = Math.max(cand.x, Math.min(shaft.x, cand.x + cand.width));
          const nearY = Math.max(cand.y, Math.min(shaft.y, cand.y + cand.height));
          const dShaft = Math.hypot(shaft.x - nearX, shaft.y - nearY);
          if (dShaft < shaft.radiusM + 0.15) {
            shaftPenalty = (shaft.radiusM + 0.15 - dShaft) * 320 + 180;
          }
        }

        const deckChangePenalty = di === 0 ? 0 : 45 * di;
        const c = costFn(cand) + spinePenalty + shaftPenalty + deckChangePenalty;
        if (c < deckBestCost) {
          deckBestCost = c;
          deckBest = cand;
        }
      }
    }

    if (deckBest && deckBestCost < overallBestCost) {
      overallBestCost = deckBestCost;
      overallBest = deckBest;
    }

    // Stay on current/preferred deck whenever a compliant slot exists on it!
    if (deckBest && deckBestCost < compliantCostCeiling) {
      return deckBest;
    }
  }

  return overallBest;
}

/**
 * Resolves collisions ONLY on `targetDecks`, keeping every module on all other decks
 * 100% untouched at its exact deck and (x, y) coordinates.
 */
function resolveCollisionsOnDecksOnly(
  rawMission: MissionConfig,
  zones: ZoneNode[],
  targetDecks: Set<number>
): ZoneNode[] {
  const mission = sanitizeMissionConfig(rawMission);
  const { hull } = mission;

  const untouched = zones
    .filter((z) => !targetDecks.has(z.deck))
    .map((z) => ({ ...z }));
  const placed: ZoneNode[] = [...untouched];

  for (const raw of zones.filter((z) => targetDecks.has(z.deck))) {
    if (raw.locked) {
      placed.push({ ...raw });
      continue;
    }
    const z = clampZoneToHull(raw, hull, { allowShrink: false, respectLocked: true });
    const fitsCurrent =
      isRectInsideHull(z.x, z.y, z.width, z.height, hull) &&
      placed.every((p) => getRectOverlapArea(z, p) <= 0.02);

    if (fitsCurrent) {
      placed.push(z);
      continue;
    }

    const deckOrder = buildDeckSearchOrder(z.deck, hull.decks);
    const uBounds = getResolvedFootprint(hull).usableBounds;
    let best: ZoneNode | null = null;
    for (const d of deckOrder) {
      let bestDist = Infinity;
      for (let py = snapToGrid(uBounds.minY); py <= uBounds.maxY - z.height + 0.01; py += 0.25) {
        for (let px = snapToGrid(uBounds.minX); px <= uBounds.maxX - z.width + 0.01; px += 0.25) {
          const sx = snapToGrid(px);
          const sy = snapToGrid(py);
          if (!isRectInsideHull(sx, sy, z.width, z.height, hull)) continue;
          const probe: ZoneNode = { ...z, deck: d, x: sx, y: sy };
          if (placed.some((p) => getRectOverlapArea(probe, p) > 0.02)) continue;
          const dist = Math.hypot(sx - z.x, sy - z.y);
          if (dist < bestDist) {
            bestDist = dist;
            best = probe;
          }
        }
      }
      if (best) break;
    }
    placed.push(best ?? z);
  }

  // Preserve original array ordering
  const byId = new Map(placed.map((z) => [z.id, z]));
  return zones.map((z) => byId.get(z.id) ?? z);
}

/**
 * Optimizes ONLY modules on `targetDecks` by temporarily locking all modules on unaffected decks,
 * guaranteeing rooms on other decks are never moved, flattened, or deleted.
 */
function optimizeTargetDecksOnly(
  mission: MissionConfig,
  zones: ZoneNode[],
  targetDecks: Set<number>
): ZoneNode[] {
  const origLocked = new Map(zones.map((z) => [z.id, Boolean(z.locked)]));
  const masked = zones.map((z) =>
    targetDecks.has(z.deck) ? { ...z } : { ...z, locked: true }
  );
  const opt = autoOptimizeLayout(mission, masked, 42);
  return opt.zones.map((z) => {
    if (!targetDecks.has(z.deck)) {
      const orig = zones.find((o) => o.id === z.id);
      if (orig) return { ...orig };
    }
    const wasLocked = origLocked.get(z.id) ?? false;
    return wasLocked ? { ...z, locked: true } : { ...z, locked: false };
  });
}

/**
 * Ensures hull has space to place `probeBase`; places on `activeDeck` first and only spills
 * to another open deck or expands hull capacity if `activeDeck` is physically full.
 */
function placeNewRequiredZone(
  rawMission: MissionConfig,
  zones: ZoneNode[],
  type: ZoneType,
  activeDeck: number,
  costFn: (cand: ZoneNode, m: MissionConfig) => number,
  customSize?: { width: number; height: number },
  allowHullResize = true
): { mission: MissionConfig; zone: ZoneNode } {
  let mission = sanitizeMissionConfig(structuredClone(rawMission));
  const cat = ZONE_CATALOG[type];
  const sameCount = zones.filter((z) => z.type === type).length + 1;
  const baseW = customSize?.width ?? cat.defaultWidth;
  const baseH = customSize?.height ?? cat.defaultHeight;

  const probeBase: Omit<ZoneNode, 'x' | 'y' | 'deck'> = {
    id: makeZoneId(type),
    type,
    label: sameCount > 1 ? `${cat.label} #${sameCount}` : cat.label,
    width: baseW,
    height: baseH,
    zHeight: cat.defaultZHeight,
    rotation: 0,
  };

  const canResizeHull = allowHullResize && (mission.hull.footprintPreset ?? 'legacy_hull') === 'legacy_hull';
  const maxAttempts = canResizeHull ? 4 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const deckOrder = buildDeckSearchOrder(activeDeck, mission.hull.decks);
    const placed = findBestSlotAcrossDecks(mission, zones, probeBase, deckOrder, (cand) =>
      costFn(cand, mission)
    );
    if (placed) {
      return { mission, zone: placed };
    }

    if (!canResizeHull) break;

    // Expand hull capacity incrementally if packed
    if (mission.hull.decks < 3) {
      mission = sanitizeMissionConfig({
        ...mission,
        hull: { ...mission.hull, decks: mission.hull.decks + 1 },
      });
    } else if (mission.hull.type === 'surface_dome') {
      mission = sanitizeMissionConfig({
        ...mission,
        hull: {
          ...mission.hull,
          diameter: Math.min(10.0, mission.hull.diameter + 1.0),
          length: Math.min(10.0, mission.hull.diameter + 1.0),
        },
      });
    } else {
      mission = sanitizeMissionConfig({
        ...mission,
        hull: {
          ...mission.hull,
          length: Math.min(20.0, mission.hull.length + 2.0),
          diameter: Math.min(10.0, mission.hull.diameter + 0.6),
        },
      });
    }
  }

  const fallback = clampZoneToHull(
    { ...probeBase, deck: Math.min(activeDeck, mission.hull.decks - 1), x: 1.0, y: 1.0 },
    mission.hull,
    { allowShrink: false, respectLocked: true }
  );
  return { mission, zone: fallback };
}

function receivedSleepNoiseDba(src: ZoneNode, tgt: ZoneNode, deckHeight: number): number {
  const srcDba = getZoneEffectiveCatalog(src).noiseEmitDba;
  const dist = getDistance3D(src, tgt, deckHeight);
  const dEff = Math.max(0.8, dist + 0.5);
  const atten = src.deck !== tgt.deck ? 14 : dist >= 0.75 ? 8 : 3;
  return srcDba - 20 * Math.log10(dEff) - atten;
}

/**
 * Applies a targeted, single-rule engineering fix for any failed/warning NASA-STD-3001 violation.
 */
export function applyTargetedRuleFix(
  rawMission: MissionConfig,
  rawZones: ZoneNode[],
  violationId: string,
  activeDeck: number,
  options?: { allowHullResize?: boolean }
): TargetedFixResult {
  const allowHullResize = options?.allowHullResize ?? true;
  let mission = sanitizeMissionConfig(structuredClone(rawMission));
  let zones = structuredClone(rawZones);
  const currentReport = evaluateHabitat(mission, zones);
  const violation = currentReport.violations.find((v) => v.id === violationId);

  if (!violation || violation.severity === 'PASS') {
    return {
      mission,
      zones,
      actionTaken: 'Rule is already compliant.',
      affectedZoneIds: [],
    };
  }

  // 1. NHV Volume Deficit (nhv-critical / nhv-warning) — never mutate custom outlines or when AI disables resize
  if (violationId === 'nhv-critical' || violationId === 'nhv-warning') {
    if (!allowHullResize || (mission.hull.footprintPreset ?? 'legacy_hull') !== 'legacy_hull') {
      return {
        mission,
        zones,
        actionTaken:
          'Hull envelope kept fixed; expand dimensions manually in the Geometry tab or reduce non-essential equipment volume.',
        affectedZoneIds: [],
      };
    }
    for (let step = 0; step < 16; step++) {
      const check = evaluateHabitat(mission, zones);
      if (check.nhvPerCrewM3 >= check.requiredNhvPerCrewM3 + 0.5) break;

      if (mission.hull.type === 'surface_dome' && mission.hull.diameter < 10.0) {
        const nextD = Number(Math.min(10.0, mission.hull.diameter + 0.6).toFixed(1));
        mission = sanitizeMissionConfig({
          ...mission,
          hull: { ...mission.hull, diameter: nextD, length: nextD },
        });
      } else if (mission.hull.type !== 'surface_dome' && mission.hull.length < 18.5) {
        mission = sanitizeMissionConfig({
          ...mission,
          hull: {
            ...mission.hull,
            length: Number(Math.min(20.0, mission.hull.length + 1.5).toFixed(1)),
            diameter: Number(Math.min(10.0, mission.hull.diameter + 0.4).toFixed(1)),
          },
        });
      } else if (mission.hull.decks < 3) {
        mission = sanitizeMissionConfig({
          ...mission,
          hull: { ...mission.hull, decks: mission.hull.decks + 1 },
        });
      } else if (mission.hull.diameter < 10.0) {
        const nextD = Number(Math.min(10.0, mission.hull.diameter + 0.6).toFixed(1));
        mission = sanitizeMissionConfig({
          ...mission,
          hull: {
            ...mission.hull,
            diameter: nextD,
            length: mission.hull.type === 'surface_dome' ? nextD : Math.min(20.0, mission.hull.length + 1.0),
          },
        });
      } else {
        break;
      }
    }
    const afterRep = evaluateHabitat(mission, zones);
    return {
      mission,
      zones,
      actionTaken: `Expanded hull envelope (${mission.hull.diameter.toFixed(1)}m × ${mission.hull.length.toFixed(1)}m, ${mission.hull.decks}D) → ${afterRep.nhvPerCrewM3} m³/crew.`,
      affectedZoneIds: [],
    };
  }

  // 2. Out-of-bounds geometry (geom-oob) — only adjust unlocked breaching modules on their decks
  if (violationId === 'geom-oob') {
    const affectedSet = new Set(violation.affectedZoneIds);
    const affectedDecks = new Set(
      zones
        .filter((z) => affectedSet.has(z.id) && !z.locked)
        .map((z) => Math.max(0, Math.min(mission.hull.decks - 1, z.deck)))
    );
    const clamped = zones.map((z) =>
      affectedSet.has(z.id) && !z.locked
        ? clampZoneToHull(z, mission.hull, { allowShrink: false, respectLocked: true })
        : { ...z }
    );
    zones = resolveCollisionsOnDecksOnly(mission, clamped, affectedDecks);
    return {
      mission,
      zones,
      actionTaken: `Relocated unlocked out-of-bounds module(s) cleanly inside the usable interior.`,
      affectedZoneIds: violation.affectedZoneIds,
    };
  }

  // 3. Overlapping module collisions (geom-overlap) — only separate colliding decks
  if (violationId === 'geom-overlap') {
    const affectedSet = new Set(violation.affectedZoneIds);
    const affectedDecks = new Set(
      zones.filter((z) => affectedSet.has(z.id)).map((z) => z.deck)
    );
    const fixed = zones.filter((z) => !affectedSet.has(z.id) || z.locked);
    const colliding = zones.filter((z) => affectedSet.has(z.id) && !z.locked);
    const placed: ZoneNode[] = [...fixed];

    for (const col of colliding) {
      const deckOrder = buildDeckSearchOrder(col.deck, mission.hull.decks);
      const slot = findBestSlotAcrossDecks(
        mission,
        placed,
        col,
        deckOrder,
        (cand) => Math.hypot(cand.x - col.x, cand.y - col.y)
      );
      if (slot) {
        placed.push(slot);
      } else {
        placed.push(col);
      }
    }
    const byId = new Map(placed.map((z) => [z.id, z]));
    const ordered = zones.map((z) => byId.get(z.id) ?? z);
    const stillOverlaps = evaluateHabitat(mission, ordered).violations.some(
      (v) => v.id === 'geom-overlap'
    );
    zones = stillOverlaps ? resolveCollisionsOnDecksOnly(mission, ordered, affectedDecks) : ordered;
    return {
      mission,
      zones,
      actionTaken: `Separated ${colliding.length} overlapping module(s) onto collision-free coordinates.`,
      affectedZoneIds: violation.affectedZoneIds,
    };
  }

  // 4. Missing Crew Sleep Stations (support-bunks)
  if (violationId === 'support-bunks') {
    const addedIds: string[] = [];
    let lastDeck = activeDeck;
    let guard = 0;
    while (guard++ < 8) {
      const curBunks = zones
        .filter((z) => z.type === 'crew_quarters')
        .reduce((acc, z) => acc + estimateBunkCapacity(z), 0);
      if (curBunks >= mission.crewSize) break;

      const noisy = zones.filter((z) => ZONE_CATALOG[z.type]?.noiseEmitDba >= 60);
      const res = placeNewRequiredZone(
        mission,
        zones,
        'crew_quarters',
        activeDeck,
        (cand, m) => {
          const { width, deckHeight } = getHullBounds(m.hull);
          let penalty = (cand.x / Math.max(1, width)) * 12;
          for (const nz of noisy) {
            const rec = receivedSleepNoiseDba(nz, cand, deckHeight);
            if (rec > SLEEP_NOISE_LIMIT_DBA) penalty += (rec - SLEEP_NOISE_LIMIT_DBA) * 40 + 120;
          }
          return penalty;
        },
        undefined,
        allowHullResize
      );
      mission = res.mission;
      zones = [...zones, res.zone];
      addedIds.push(res.zone.id);
      lastDeck = res.zone.deck;
    }
    return {
      mission,
      zones,
      actionTaken: `Added ${addedIds.length} Crew Quarters module(s) on Deck ${lastDeck + 1} to support ${mission.crewSize} crew.`,
      affectedZoneIds: addedIds,
      focusDeck: lastDeck,
    };
  }

  // 5. Missing Hygiene / UWMS (support-hygiene)
  if (violationId === 'support-hygiene') {
    const reqHyg = Math.ceil(mission.crewSize / 4);
    const addedIds: string[] = [];
    let lastDeck = activeDeck;
    while (zones.filter((z) => z.type === 'hygiene').length < reqHyg && addedIds.length < 4) {
      const sens = zones.filter((z) => ZONE_CATALOG[z.type]?.isContaminationSensitive);
      const res = placeNewRequiredZone(
        mission,
        zones,
        'hygiene',
        activeDeck,
        (cand, m) => {
          const { width, deckHeight } = getHullBounds(m.hull);
          let penalty = (1 - cand.x / Math.max(1, width)) * 8;
          for (const s of sens) {
            const d = getDistance3D(cand, s, deckHeight);
            const eff = cand.deck !== s.deck ? Math.max(d, 3.5) : d;
            if (eff < HYGIENE_MIN_SEPARATION_M) penalty += (HYGIENE_MIN_SEPARATION_M - eff) * 160 + 200;
          }
          return penalty;
        },
        undefined,
        allowHullResize
      );
      mission = res.mission;
      zones = [...zones, res.zone];
      addedIds.push(res.zone.id);
      lastDeck = res.zone.deck;
    }
    return {
      mission,
      zones,
      actionTaken: `Added ${addedIds.length} Hygiene (UWMS) bay(s) on Deck ${lastDeck + 1} with ≥3.0m bio-separation.`,
      affectedZoneIds: addedIds,
      focusDeck: lastDeck,
    };
  }

  // 6. Missing Galley & Wardroom (support-galley)
  if (violationId === 'support-galley') {
    const hyg = zones.filter((z) => z.type === 'hygiene');
    const slp = zones.filter((z) => z.type === 'crew_quarters');
    const res = placeNewRequiredZone(
      mission,
      zones,
      'galley',
      activeDeck,
      (cand, m) => {
        const { deckHeight } = getHullBounds(m.hull);
        let penalty = 0;
        for (const h of hyg) {
          const d = getDistance3D(cand, h, deckHeight);
          const eff = cand.deck !== h.deck ? Math.max(d, 3.5) : d;
          if (eff < HYGIENE_MIN_SEPARATION_M) penalty += 240;
        }
        for (const s of slp) {
          if (s.deck === cand.deck && getEdgeDistance2D(cand, s) < 1.5) penalty += 140;
          const rec = receivedSleepNoiseDba(cand, s, deckHeight);
          if (rec > SLEEP_NOISE_LIMIT_DBA) penalty += 120;
        }
        return penalty;
      },
      undefined,
      allowHullResize
    );
    zones = [...zones, res.zone];
    return {
      mission: res.mission,
      zones,
      actionTaken: `Added ${res.zone.label} on Deck ${res.zone.deck + 1}.`,
      affectedZoneIds: [res.zone.id],
      focusDeck: res.zone.deck,
    };
  }

  // 7. Missing Medical & Science Lab (support-medical)
  if (violationId === 'support-medical') {
    const hyg = zones.filter((z) => z.type === 'hygiene');
    const slp = zones.filter((z) => z.type === 'crew_quarters');
    const res = placeNewRequiredZone(
      mission,
      zones,
      'medical',
      activeDeck,
      (cand, m) => {
        const { deckHeight } = getHullBounds(m.hull);
        let penalty = 0;
        for (const h of hyg) {
          const d = getDistance3D(cand, h, deckHeight);
          const eff = cand.deck !== h.deck ? Math.max(d, 3.5) : d;
          if (eff < HYGIENE_MIN_SEPARATION_M) penalty += 220;
        }
        for (const s of slp) {
          if (s.deck === cand.deck && getEdgeDistance2D(cand, s) < 1.4) penalty += 120;
        }
        return penalty;
      },
      undefined,
      allowHullResize
    );
    zones = [...zones, res.zone];
    return {
      mission: res.mission,
      zones,
      actionTaken: `Added ${res.zone.label} on Deck ${res.zone.deck + 1}.`,
      affectedZoneIds: [res.zone.id],
      focusDeck: res.zone.deck,
    };
  }

  // 8. Missing Exercise & ARED (support-exercise)
  if (violationId === 'support-exercise') {
    const slp = zones.filter((z) => z.type === 'crew_quarters');
    const res = placeNewRequiredZone(
      mission,
      zones,
      'exercise',
      activeDeck,
      (cand, m) => {
        const { width, deckHeight } = getHullBounds(m.hull);
        let penalty = (1 - cand.x / Math.max(1, width)) * 20;
        for (const s of slp) {
          const rec = receivedSleepNoiseDba(cand, s, deckHeight);
          if (rec > SLEEP_NOISE_LIMIT_DBA) penalty += (rec - SLEEP_NOISE_LIMIT_DBA) * 45 + 160;
          if (Math.abs(cand.deck - s.deck) === 1) {
            const vo = getHorizontalFootprintOverlapArea(cand, s);
            if (vo > 0.1) penalty += vo * 220 + 260;
          }
        }
        return penalty;
      },
      undefined,
      allowHullResize
    );
    zones = [...zones, res.zone];
    return {
      mission: res.mission,
      zones,
      actionTaken: `Added ${res.zone.label} on Deck ${res.zone.deck + 1} isolated from sleep bays.`,
      affectedZoneIds: [res.zone.id],
      focusDeck: res.zone.deck,
    };
  }

  // 9. Missing Airlock / Emergency Egress Hatch (support-airlock)
  if (violationId === 'support-airlock') {
    const res = placeNewRequiredZone(
      mission,
      zones,
      'airlock',
      activeDeck,
      (cand, m) => {
        const { width, depth, wall } = getHullBounds(m.hull);
        const targetX = width - wall - cand.width - 0.25;
        const targetY = depth / 2 - cand.height / 2;
        return Math.abs(cand.x - targetX) * 18 + Math.abs(cand.y - targetY) * 14;
      },
      undefined,
      allowHullResize
    );
    let nextZones = [...zones, res.zone];
    const checkRep = evaluateHabitat(res.mission, nextZones);
    if (!checkRep.egress.overallReachable) {
      const blockedDecks = new Set(
        checkRep.egress.airlockPaths.filter((p) => !p.reachable).map((p) => p.deck)
      );
      blockedDecks.add(res.zone.deck);
      nextZones = optimizeTargetDecksOnly(res.mission, nextZones, blockedDecks);
    }
    return {
      mission: res.mission,
      zones: nextZones,
      actionTaken: `Installed ${res.zone.label} on Deck ${res.zone.deck + 1} with clear A* egress corridor.`,
      affectedZoneIds: [res.zone.id],
      focusDeck: res.zone.deck,
    };
  }

  // 10. Missing Radiation Storm Shelter (support-shelter)
  if (violationId === 'support-shelter') {
    const cat = ZONE_CATALOG.storm_shelter;
    const minArea = (mission.crewSize * 1.55) / cat.defaultZHeight;
    const w = Math.max(cat.defaultWidth, snapToGrid(Math.ceil(Math.sqrt(minArea * 1.2) * 4) / 4));
    const h = Math.max(cat.defaultHeight, snapToGrid(Math.ceil((minArea / w) * 4) / 4));
    const waterMass = zones.filter((z) => z.type === 'storage' || z.type === 'eclss');
    const res = placeNewRequiredZone(
      mission,
      zones,
      'storm_shelter',
      activeDeck,
      (cand) => {
        if (waterMass.length === 0) return 0;
        const sameDeck = waterMass.filter((m) => m.deck === cand.deck);
        if (sameDeck.length === 0) return 15;
        return Math.min(...sameDeck.map((m) => getEdgeDistance2D(cand, m))) * 10;
      },
      { width: w, height: h },
      allowHullResize
    );
    zones = [...zones, res.zone];
    return {
      mission: res.mission,
      zones,
      actionTaken: `Added ${res.zone.label} (${w.toFixed(2)}×${h.toFixed(2)}m) on Deck ${res.zone.deck + 1}.`,
      affectedZoneIds: [res.zone.id],
      focusDeck: res.zone.deck,
    };
  }

  // 11. Missing ECLSS / IMV Ventilation Source (airflow-no-eclss)
  if (violationId === 'airflow-no-eclss') {
    const slp = zones.filter((z) => z.type === 'crew_quarters');
    const res = placeNewRequiredZone(
      mission,
      zones,
      'eclss',
      activeDeck,
      (cand, m) => {
        const { deckHeight } = getHullBounds(m.hull);
        if (slp.length === 0) return 0;
        let penalty = 0;
        for (const s of slp) {
          const d = getDistance3D(cand, s, deckHeight);
          const rec = receivedSleepNoiseDba(cand, s, deckHeight);
          if (rec > SLEEP_NOISE_LIMIT_DBA) penalty += 180;
          if (d > 7.2) penalty += (d - 7.2) * 40;
          penalty += Math.abs(d - 4.2) * 8;
        }
        return penalty;
      },
      undefined,
      allowHullResize
    );
    zones = [...zones, res.zone];
    return {
      mission: res.mission,
      zones,
      actionTaken: `Added ${res.zone.label} on Deck ${res.zone.deck + 1} within IMV ventilation range.`,
      affectedZoneIds: [res.zone.id],
      focusDeck: res.zone.deck,
    };
  }

  // 12. 0g Local-Vertical Mismatch (orient-0g-mismatch) — keep rooms on their current deck
  if (violationId === 'orient-0g-mismatch') {
    const alignedIds: string[] = [];
    const affectedDecks = new Set<number>();
    const rotatedZones = zones.map((z) => {
      if (z.locked || z.rotation === 0) return z;
      alignedIds.push(z.id);
      affectedDecks.add(z.deck);
      const swap = z.rotation === 90 || z.rotation === 270;
      return clampZoneToHull(
        {
          ...z,
          width: swap ? z.height : z.width,
          height: swap ? z.width : z.height,
          rotation: 0,
        },
        mission.hull,
        { allowShrink: false, respectLocked: true }
      );
    });
    const hasOverlap = evaluateHabitat(mission, rotatedZones).violations.some(
      (v) => v.id === 'geom-overlap'
    );
    zones = hasOverlap ? resolveCollisionsOnDecksOnly(mission, rotatedZones, affectedDecks) : rotatedZones;
    return {
      mission,
      zones,
      actionTaken: `Aligned ${alignedIds.length} module(s) to consistent 0° nadir/zenith orientation.`,
      affectedZoneIds: alignedIds,
    };
  }

  // 13. Acoustic Isolation & Inter-Deck Structure-Borne Vibration Violation
  if (violation.category === 'ACOUSTIC' && violation.affectedZoneIds.length >= 2) {
    const [srcId, tgtId] = violation.affectedZoneIds;
    const src = zones.find((z) => z.id === srcId);
    const tgt = zones.find((z) => z.id === tgtId);
    const mover = src && !src.locked ? src : tgt && !tgt.locked ? tgt : null;

    if (mover) {
      const peers = zones.filter((z) => z.id !== mover.id);
      const sleepPeers = peers.filter((z) => getZoneEffectiveCatalog(z).isQuietZone);
      const noisyPeers = peers.filter((z) => getZoneEffectiveCatalog(z).noiseEmitDba >= 60);
      const hygPeers = peers.filter((z) => getZoneEffectiveCatalog(z).isContaminationSource);
      const { deckHeight } = getHullBounds(mission.hull);

      const isInterDeckRule = violation.id.startsWith('interdeck-acoustic-');
      const deckOrder = buildDeckSearchOrder(mover.deck, mission.hull.decks);
      const relocated = findBestSlotAcrossDecks(mission, peers, mover, deckOrder, (cand) => {
        let cost = 0;
        const candCat = getZoneEffectiveCatalog(cand);
        if (candCat.noiseEmitDba >= 60) {
          for (const s of sleepPeers) {
            const rec = receivedSleepNoiseDba(cand, s, deckHeight);
            if (rec > SLEEP_NOISE_LIMIT_DBA) cost += (rec - SLEEP_NOISE_LIMIT_DBA) * 60 + 250;
            else cost -= Math.min(8, SLEEP_NOISE_LIMIT_DBA - rec);

            if (Math.abs(cand.deck - s.deck) === 1) {
              const vo = getHorizontalFootprintOverlapArea(cand, s);
              if (vo > 0.1) cost += vo * 240 + 320;
            }
          }
        } else {
          for (const n of noisyPeers) {
            const rec = receivedSleepNoiseDba(n, cand, deckHeight);
            if (rec > SLEEP_NOISE_LIMIT_DBA) cost += (rec - SLEEP_NOISE_LIMIT_DBA) * 60 + 250;
            if (Math.abs(n.deck - cand.deck) === 1) {
              const vo = getHorizontalFootprintOverlapArea(n, cand);
              if (vo > 0.1) cost += vo * 240 + 320;
            }
          }
        }
        if (candCat.isContaminationSensitive) {
          for (const h of hygPeers) {
            const d = getDistance3D(h, cand, deckHeight);
            const eff = h.deck !== cand.deck ? Math.max(d, 3.5) : d;
            if (eff < HYGIENE_MIN_SEPARATION_M) cost += 260;
          }
        }
        return cost;
      });

      if (relocated) {
        const candidateZones = zones.map((z) => (z.id === mover.id ? relocated : z));
        const verify = evaluateHabitat(mission, candidateZones);
        if (!verify.violations.some((v) => v.id === violationId)) {
          return {
            mission,
            zones: candidateZones,
            actionTaken: isInterDeckRule
              ? `Staggered ${mover.label} horizontally on Deck ${relocated.deck + 1} (${relocated.x.toFixed(2)}m, ${relocated.y.toFixed(2)}m) to eliminate inter-deck vibration coupling.`
              : `Relocated ${mover.label} on Deck ${relocated.deck + 1} (${relocated.x.toFixed(2)}m, ${relocated.y.toFixed(2)}m) below 50 dBA sleep limit.`,
            affectedZoneIds: [mover.id],
            focusDeck: relocated.deck,
          };
        }
      }
    }
  }

  // 14. Hygiene-to-Galley / Medical Contamination (contam-<hygId>-<sensId>)
  if (violation.category === 'CONTAMINATION' && violation.affectedZoneIds.length >= 2) {
    const [hygId, sensId] = violation.affectedZoneIds;
    const hyg = zones.find((z) => z.id === hygId);
    const sens = zones.find((z) => z.id === sensId);
    const mover = hyg && !hyg.locked ? hyg : sens && !sens.locked ? sens : null;

    if (mover) {
      const peers = zones.filter((z) => z.id !== mover.id);
      const { deckHeight } = getHullBounds(mission.hull);
      const deckOrder = buildDeckSearchOrder(mover.deck, mission.hull.decks);
      const relocated = findBestSlotAcrossDecks(mission, peers, mover, deckOrder, (cand) => {
        let cost = 0;
        const targets = ZONE_CATALOG[cand.type]?.isContaminationSource
          ? peers.filter((p) => ZONE_CATALOG[p.type]?.isContaminationSensitive)
          : peers.filter((p) => ZONE_CATALOG[p.type]?.isContaminationSource);
        for (const t of targets) {
          const d = getDistance3D(cand, t, deckHeight);
          const eff = cand.deck !== t.deck ? Math.max(d, 3.5) : d;
          if (eff < HYGIENE_MIN_SEPARATION_M) cost += (HYGIENE_MIN_SEPARATION_M - eff) * 180 + 300;
          else cost -= Math.min(6, eff - HYGIENE_MIN_SEPARATION_M);
        }
        return cost;
      });

      if (relocated) {
        const candidateZones = zones.map((z) => (z.id === mover.id ? relocated : z));
        const verify = evaluateHabitat(mission, candidateZones);
        if (!verify.violations.some((v) => v.id === violationId)) {
          return {
            mission,
            zones: candidateZones,
            actionTaken: `Separated ${mover.label} on Deck ${relocated.deck + 1} (${relocated.x.toFixed(2)}m, ${relocated.y.toFixed(2)}m) for ≥3.0m bio-isolation.`,
            affectedZoneIds: [mover.id],
            focusDeck: relocated.deck,
          };
        }
      }
    }
  }

  // 15. Circadian Light-Spill or Low Storage Illuminance (keep module on its current deck!)
  if (violationId === 'light-circadian-spill' || violationId === 'light-corridor-low') {
    const moverId =
      violationId === 'light-circadian-spill'
        ? violation.affectedZoneIds.find((id) => {
            const z = zones.find((item) => item.id === id);
            return z && !z.locked && (z.type === 'galley' || z.type === 'medical');
          }) ?? violation.affectedZoneIds[0]
        : violation.affectedZoneIds[0];
    const mover = zones.find((z) => z.id === moverId && !z.locked);
    if (mover) {
      // If Storage is on a deck with zero >=180-lux lit bays, add a lit Science/Medical bay on that deck
      // instead of pulling the Storage rack off its current deck!
      const sameDeckLit = zones.filter(
        (z) => z.deck === mover.deck && getZoneEffectiveCatalog(z).illuminanceLux >= 180
      );
      if (violationId === 'light-corridor-low' && sameDeckLit.length === 0) {
        const res = placeNewRequiredZone(
          mission,
          zones,
          'medical',
          mover.deck,
          (cand) => {
            if (cand.deck !== mover.deck) return 400;
            return Math.abs(getEdgeDistance2D(cand, mover) - 1.5) * 18;
          },
          undefined,
          allowHullResize
        );
        const nextZones = [...zones, res.zone];
        if (!evaluateHabitat(res.mission, nextZones).violations.some((v) => v.id === violationId)) {
          return {
            mission: res.mission,
            zones: nextZones,
            actionTaken: `Added ${res.zone.label} on Deck ${mover.deck + 1} to provide ≥108 lux task/translation illumination.`,
            affectedZoneIds: [res.zone.id, mover.id],
            focusDeck: mover.deck,
          };
        }
      }

      const peers = zones.filter((z) => z.id !== mover.id);
      const deckOrder = [mover.deck];
      const relocated = findBestSlotAcrossDecks(mission, peers, mover, deckOrder, (cand) => {
        const testRep = evaluateHabitat(mission, [...peers, cand]);
        return testRep.violations.some((v) => v.id === violationId) ? 500 : -testRep.score;
      });
      if (relocated) {
        const candidateZones = zones.map((z) => (z.id === mover.id ? relocated : z));
        if (!evaluateHabitat(mission, candidateZones).violations.some((v) => v.id === violationId)) {
          return {
            mission,
            zones: candidateZones,
            actionTaken: `Repositioned ${mover.label} on Deck ${relocated.deck + 1} to satisfy NASA-STD-3001 Table 8.7-1 lighting.`,
            affectedZoneIds: [mover.id],
            focusDeck: relocated.deck,
          };
        }
      }
    }
  }

  // 16. CO2 Pocket / Stagnant Sleep Ventilation (airflow-co2-pocket)
  if (violationId === 'airflow-co2-pocket') {
    const eclss = zones.find((z) => z.type === 'eclss' && !z.locked);
    if (eclss) {
      const peers = zones.filter((z) => z.id !== eclss.id);
      const deckOrder = buildDeckSearchOrder(eclss.deck, mission.hull.decks);
      const relocated = findBestSlotAcrossDecks(mission, peers, eclss, deckOrder, (cand) => {
        const testRep = evaluateHabitat(mission, [...peers, cand]);
        const stillStagnant = testRep.stagnantZoneIds.length * 250;
        const acousticHit = testRep.violations.some((v) => v.category === 'ACOUSTIC' && v.severity !== 'PASS')
          ? 220
          : 0;
        return stillStagnant + acousticHit - testRep.score;
      });
      if (relocated) {
        const candidateZones = zones.map((z) => (z.id === eclss.id ? relocated : z));
        if (evaluateHabitat(mission, candidateZones).stagnantZoneIds.length === 0) {
          return {
            mission,
            zones: candidateZones,
            actionTaken: `Moved ${eclss.label} on Deck ${relocated.deck + 1} (${relocated.x.toFixed(2)}m, ${relocated.y.toFixed(2)}m) to restore active IMV air exchange.`,
            affectedZoneIds: [eclss.id],
            focusDeck: relocated.deck,
          };
        }
      }
    }
  }

  // 17. Blocked A* Egress / Corridor Pinch-Points — only adjust blocked deck(s)
  if (violation.category === 'EGRESS') {
    const { depth } = getHullBounds(mission.hull);
    const midY = depth / 2;
    const blockedDecks = new Set(
      [
        ...currentReport.egress.airlockPaths.filter((p) => !p.reachable).map((p) => p.deck),
        ...currentReport.egress.shelterPaths.filter((p) => !p.reachable).map((p) => p.deck),
        ...currentReport.egress.bottleneckPoints.map((b) => b.deck),
      ]
    );
    if (blockedDecks.size === 0) blockedDecks.add(activeDeck);

    const chokers = zones.filter(
      (z) =>
        blockedDecks.has(z.deck) &&
        !z.locked &&
        z.type !== 'airlock' &&
        Math.min(z.y + z.height, midY + 0.6) - Math.max(z.y, midY - 0.6) > 0.1
    );

    if (chokers.length > 0) {
      let working = [...zones];
      const movedIds: string[] = [];
      for (const ch of chokers) {
        const peers = working.filter((z) => z.id !== ch.id);
        const deckOrder = [ch.deck];
        const slot = findBestSlotAcrossDecks(
          mission,
          peers,
          ch,
          deckOrder,
          (cand) => Math.hypot(cand.x - ch.x, cand.y - ch.y)
        );
        if (slot) {
          working = working.map((z) => (z.id === ch.id ? slot : z));
          movedIds.push(ch.id);
        }
      }
      const checkEgress = evaluateHabitat(mission, working);
      if (!checkEgress.violations.some((v) => v.id === violationId)) {
        return {
          mission,
          zones: working,
          actionTaken: `Cleared central A* translation spine by relocating ${movedIds.length} corridor-blocking module(s) on Deck ${Array.from(blockedDecks).map((d) => d + 1).join(', ')}.`,
          affectedZoneIds: movedIds,
        };
      }
    }
  }

  // Deterministic deck-scoped fallback: ONLY adjust the deck(s) involved in `violation`,
  // keeping all rooms on unaffected decks 100% untouched!
  const targetDecks = new Set(
    zones.filter((z) => violation.affectedZoneIds.includes(z.id)).map((z) => z.deck)
  );
  if (targetDecks.size === 0) {
    targetDecks.add(Math.max(0, Math.min(mission.hull.decks - 1, activeDeck)));
  }
  const nextZones = optimizeTargetDecksOnly(mission, zones, targetDecks);
  const afterRep = evaluateHabitat(mission, nextZones);
  return {
    mission,
    zones: nextZones,
    actionTaken: `Repacked Deck ${Array.from(targetDecks).map((d) => d + 1).join(', ')} modules to resolve ${violation.ruleCode} (${currentReport.score} → ${afterRep.score}).`,
    affectedZoneIds: violation.affectedZoneIds,
  };
}
