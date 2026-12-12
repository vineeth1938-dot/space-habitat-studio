import { MissionConfig, ZoneNode, ZoneType } from '../types/habitat';
import { ZONE_CATALOG } from '../data/zoneCatalog';
import {
  clampZoneToHull,
  getDistance3D,
  getEdgeDistance2D,
  getHullBounds,
  getRectOverlapArea,
  isRectInsideHull,
  resolveDeckAndHullCollisions,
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

function buildDeckSearchOrder(activeDeck: number, totalDecks: number, preferOtherDecks = false): number[] {
  const order: number[] = [];
  if (!preferOtherDecks && activeDeck >= 0 && activeDeck < totalDecks) {
    order.push(activeDeck);
  }
  for (let d = 0; d < totalDecks; d++) {
    if (!order.includes(d)) order.push(d);
  }
  if (preferOtherDecks && activeDeck >= 0 && activeDeck < totalDecks && !order.includes(activeDeck)) {
    order.push(activeDeck);
  }
  return order;
}

/**
 * Finds the best collision-free placement for `probeBase` across `deckOrder`.
 * Lower `costFn` is better. Strongly prefers keeping the central A* translation spine clear.
 */
function findBestSlotAcrossDecks(
  mission: MissionConfig,
  existingZones: ZoneNode[],
  probeBase: Omit<ZoneNode, 'x' | 'y' | 'deck'>,
  deckOrder: number[],
  costFn: (candidate: ZoneNode) => number
): ZoneNode | null {
  const { hull } = mission;
  const { width, depth, wall } = getHullBounds(hull);
  const midY = depth / 2;

  let best: ZoneNode | null = null;
  let bestCost = Infinity;

  for (const d of deckOrder) {
    const deckPeers = existingZones.filter((z) => z.deck === d && z.id !== probeBase.id);

    const yCandidates: number[] = [
      snapToGrid(wall + 0.25),
      snapToGrid(depth - wall - probeBase.height - 0.25),
    ];
    for (let y = snapToGrid(wall + 0.25); y <= depth - wall - probeBase.height; y += 0.25) {
      const sy = snapToGrid(y);
      if (!yCandidates.includes(sy)) yCandidates.push(sy);
    }

    for (const sy of yCandidates) {
      for (let x = snapToGrid(wall + 0.25); x <= width - wall - probeBase.width; x += 0.25) {
        const sx = snapToGrid(x);
        if (!isRectInsideHull(sx, sy, probeBase.width, probeBase.height, hull)) continue;

        const cand: ZoneNode = {
          ...probeBase,
          deck: d,
          x: sx,
          y: sy,
        };
        if (deckPeers.some((other) => getRectOverlapArea(cand, other) > 0.01)) continue;

        // Spine clearance penalty (keep midY +/- 0.6m open unless Airlock at endcap)
        let spinePenalty = 0;
        if (cand.type !== 'airlock') {
          const overlapSpine = Math.max(
            0,
            Math.min(cand.y + cand.height, midY + 0.6) - Math.max(cand.y, midY - 0.6)
          );
          spinePenalty = overlapSpine * 120;
        }

        const c = costFn(cand) + spinePenalty;
        if (c < bestCost) {
          bestCost = c;
          best = cand;
        }
      }
    }
  }

  return best;
}

/**
 * Ensures hull has space to place `probeBase`; if every current deck is packed, expands decks (up to 3)
 * or hull length/diameter slightly so required life-support modules can always be added cleanly.
 */
function placeNewRequiredZone(
  rawMission: MissionConfig,
  zones: ZoneNode[],
  type: ZoneType,
  activeDeck: number,
  costFn: (cand: ZoneNode, m: MissionConfig) => number,
  customSize?: { width: number; height: number },
  preferOtherDecks = false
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

  for (let attempt = 0; attempt < 4; attempt++) {
    const deckOrder = buildDeckSearchOrder(activeDeck, mission.hull.decks, preferOtherDecks);
    const placed = findBestSlotAcrossDecks(mission, zones, probeBase, deckOrder, (cand) =>
      costFn(cand, mission)
    );
    if (placed) {
      return { mission, zone: placed };
    }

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
    mission.hull
  );
  return { mission, zone: fallback };
}

function receivedSleepNoiseDba(src: ZoneNode, tgt: ZoneNode, deckHeight: number): number {
  const srcDba = ZONE_CATALOG[src.type]?.noiseEmitDba ?? 45;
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
  activeDeck: number
): TargetedFixResult {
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

  // 1. NHV Volume Deficit (nhv-critical / nhv-warning)
  if (violationId === 'nhv-critical' || violationId === 'nhv-warning') {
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

  // 2. Out-of-bounds geometry (geom-oob)
  if (violationId === 'geom-oob') {
    const clamped = zones.map((z) => clampZoneToHull(z, mission.hull));
    zones = resolveDeckAndHullCollisions(mission, clamped);
    return {
      mission,
      zones,
      actionTaken: `Clamped ${violation.affectedZoneIds.length} module(s) inside the pressure hull boundary.`,
      affectedZoneIds: violation.affectedZoneIds,
    };
  }

  // 3. Overlapping module collisions (geom-overlap)
  if (violationId === 'geom-overlap') {
    const affectedSet = new Set(violation.affectedZoneIds);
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
        (cand) => Math.hypot(cand.x - col.x, cand.y - col.y) + (cand.deck !== col.deck ? 8 : 0)
      );
      if (slot) {
        placed.push(slot);
      } else {
        placed.push(col);
      }
    }
    const stillOverlaps = evaluateHabitat(mission, placed).violations.some(
      (v) => v.id === 'geom-overlap'
    );
    zones = stillOverlaps ? resolveDeckAndHullCollisions(mission, placed) : placed;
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
      const res = placeNewRequiredZone(mission, zones, 'crew_quarters', activeDeck, (cand, m) => {
        const { width, deckHeight } = getHullBounds(m.hull);
        let penalty = (cand.x / Math.max(1, width)) * 12;
        for (const nz of noisy) {
          const rec = receivedSleepNoiseDba(nz, cand, deckHeight);
          if (rec > SLEEP_NOISE_LIMIT_DBA) penalty += (rec - SLEEP_NOISE_LIMIT_DBA) * 40 + 120;
        }
        return penalty;
      });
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
      const res = placeNewRequiredZone(mission, zones, 'hygiene', activeDeck, (cand, m) => {
        const { width, deckHeight } = getHullBounds(m.hull);
        let penalty = (1 - cand.x / Math.max(1, width)) * 8;
        for (const s of sens) {
          const d = getDistance3D(cand, s, deckHeight);
          const eff = cand.deck !== s.deck ? Math.max(d, 3.5) : d;
          if (eff < HYGIENE_MIN_SEPARATION_M) penalty += (HYGIENE_MIN_SEPARATION_M - eff) * 160 + 200;
        }
        return penalty;
      });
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
    const res = placeNewRequiredZone(mission, zones, 'galley', activeDeck, (cand, m) => {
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
    });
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
    const res = placeNewRequiredZone(mission, zones, 'medical', activeDeck, (cand, m) => {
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
    });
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
        }
        return penalty;
      },
      undefined,
      mission.hull.decks > 1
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
    const res = placeNewRequiredZone(mission, zones, 'airlock', activeDeck, (cand, m) => {
      const { width, depth, wall } = getHullBounds(m.hull);
      const targetX = width - wall - cand.width - 0.25;
      const targetY = depth / 2 - cand.height / 2;
      return Math.abs(cand.x - targetX) * 18 + Math.abs(cand.y - targetY) * 14;
    });
    let nextZones = [...zones, res.zone];
    const checkRep = evaluateHabitat(res.mission, nextZones);
    if (!checkRep.egress.overallReachable) {
      const opt = autoOptimizeLayout(res.mission, nextZones, 42);
      nextZones = opt.zones;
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
    const waterMass = zones.filter((z) => z.type === 'stowage' || z.type === 'eclss');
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
      { width: w, height: h }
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
    const res = placeNewRequiredZone(mission, zones, 'eclss', activeDeck, (cand, m) => {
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
    });
    zones = [...zones, res.zone];
    return {
      mission: res.mission,
      zones,
      actionTaken: `Added ${res.zone.label} on Deck ${res.zone.deck + 1} within IMV ventilation range.`,
      affectedZoneIds: [res.zone.id],
      focusDeck: res.zone.deck,
    };
  }

  // 12. 0g Local-Vertical Mismatch (orient-0g-mismatch)
  if (violationId === 'orient-0g-mismatch') {
    const alignedIds: string[] = [];
    const rotatedZones = zones.map((z) => {
      if (z.locked || z.rotation === 0) return z;
      alignedIds.push(z.id);
      const swap = z.rotation === 90 || z.rotation === 270;
      return clampZoneToHull(
        {
          ...z,
          width: swap ? z.height : z.width,
          height: swap ? z.width : z.height,
          rotation: 0,
        },
        mission.hull
      );
    });
    const hasOverlap = evaluateHabitat(mission, rotatedZones).violations.some(
      (v) => v.id === 'geom-overlap'
    );
    zones = hasOverlap ? resolveDeckAndHullCollisions(mission, rotatedZones) : rotatedZones;
    return {
      mission,
      zones,
      actionTaken: `Aligned ${alignedIds.length} module(s) to consistent 0° nadir/zenith orientation.`,
      affectedZoneIds: alignedIds,
    };
  }

  // 13. Acoustic Isolation Violation (acoustic-<srcId>-<tgtId>)
  if (violation.category === 'ACOUSTIC' && violation.affectedZoneIds.length >= 2) {
    const [srcId, tgtId] = violation.affectedZoneIds;
    const src = zones.find((z) => z.id === srcId);
    const tgt = zones.find((z) => z.id === tgtId);
    const mover = src && !src.locked ? src : tgt && !tgt.locked ? tgt : null;

    if (mover) {
      const peers = zones.filter((z) => z.id !== mover.id);
      const sleepPeers = peers.filter((z) => ZONE_CATALOG[z.type]?.isQuietZone);
      const noisyPeers = peers.filter((z) => ZONE_CATALOG[z.type]?.noiseEmitDba >= 60);
      const hygPeers = peers.filter((z) => ZONE_CATALOG[z.type]?.isContaminationSource);
      const { deckHeight } = getHullBounds(mission.hull);

      const deckOrder = buildDeckSearchOrder(
        mover.deck,
        mission.hull.decks,
        mission.hull.decks > 1
      );
      const relocated = findBestSlotAcrossDecks(mission, peers, mover, deckOrder, (cand) => {
        let cost = 0;
        if (ZONE_CATALOG[cand.type]?.noiseEmitDba >= 60) {
          for (const s of sleepPeers) {
            const rec = receivedSleepNoiseDba(cand, s, deckHeight);
            if (rec > SLEEP_NOISE_LIMIT_DBA) cost += (rec - SLEEP_NOISE_LIMIT_DBA) * 60 + 250;
            else cost -= Math.min(8, SLEEP_NOISE_LIMIT_DBA - rec);
          }
        } else {
          for (const n of noisyPeers) {
            const rec = receivedSleepNoiseDba(n, cand, deckHeight);
            if (rec > SLEEP_NOISE_LIMIT_DBA) cost += (rec - SLEEP_NOISE_LIMIT_DBA) * 60 + 250;
          }
        }
        if (ZONE_CATALOG[cand.type]?.isContaminationSensitive) {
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
            actionTaken: `Relocated ${mover.label} to Deck ${relocated.deck + 1} (${relocated.x.toFixed(2)}m, ${relocated.y.toFixed(2)}m) below 50 dBA sleep limit.`,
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
      const deckOrder = buildDeckSearchOrder(
        mover.deck,
        mission.hull.decks,
        mission.hull.decks > 1
      );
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
            actionTaken: `Separated ${mover.label} to Deck ${relocated.deck + 1} (${relocated.x.toFixed(2)}m, ${relocated.y.toFixed(2)}m) for ≥3.0m bio-isolation.`,
            affectedZoneIds: [mover.id],
            focusDeck: relocated.deck,
          };
        }
      }
    }
  }

  // 15. Circadian Light-Spill or Low Stowage Illuminance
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
      const peers = zones.filter((z) => z.id !== mover.id);
      const deckOrder = buildDeckSearchOrder(mover.deck, mission.hull.decks);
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
            actionTaken: `Moved ${eclss.label} to (${relocated.x.toFixed(2)}m, ${relocated.y.toFixed(2)}m) to restore active IMV air exchange.`,
            affectedZoneIds: [eclss.id],
            focusDeck: relocated.deck,
          };
        }
      }
    }
  }

  // 17. Blocked A* Egress / Corridor Pinch-Points (or crowded fallback for Acoustic/Contam)
  if (violation.category === 'EGRESS') {
    const { depth } = getHullBounds(mission.hull);
    const midY = depth / 2;
    const chokers = zones.filter(
      (z) =>
        !z.locked &&
        z.type !== 'airlock' &&
        Math.min(z.y + z.height, midY + 0.6) - Math.max(z.y, midY - 0.6) > 0.1
    );

    if (chokers.length > 0) {
      let working = [...zones];
      const movedIds: string[] = [];
      for (const ch of chokers) {
        const peers = working.filter((z) => z.id !== ch.id);
        const deckOrder = buildDeckSearchOrder(ch.deck, mission.hull.decks);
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
          actionTaken: `Cleared central A* translation spine by relocating ${movedIds.length} corridor-blocking module(s).`,
          affectedZoneIds: movedIds,
        };
      }
    }
  }

  // Deterministic multi-constraint fallback when single-room move is blocked by tight packing
  const opt = autoOptimizeLayout(mission, zones, 42);
  return {
    mission,
    zones: opt.zones,
    actionTaken: `Repacked habitat modules to resolve ${violation.ruleCode} (${opt.beforeReport.score} → ${opt.afterReport.score}).`,
    affectedZoneIds: violation.affectedZoneIds,
  };
}
