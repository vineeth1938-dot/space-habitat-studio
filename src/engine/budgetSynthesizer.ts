import {
  COST_BASIS_DISCLAIMER,
  getCompatibleHullMaterials,
  getCompatibleShieldingMaterials,
  getLaunchCostPerKg,
  HULL_MATERIALS,
  INTERIOR_MATERIALS,
  LAUNCH_PROVIDERS,
  SHIELDING_MATERIALS,
} from '../data/materialCatalog';
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';
import { evaluateStormShelterStress, getStormPreset } from '../services/noaaSpaceWeather';
import {
  EvaluationReport,
  FootprintPresetId,
  GravityRegime,
  HabitatCostBreakdown,
  HabitatMaterialsConfig,
  HullGeometry,
  HullMaterialId,
  InteriorMaterialId,
  LaunchProviderId,
  MissionConfig,
  MissionResourcesConfig,
  ShieldingMaterialId,
  StormStressResult,
  ZoneNode,
  ZoneType,
} from '../types/habitat';
import { autoOptimizeLayout } from './autoOptimize';
import {
  clampZoneToHull,
  computeHullMetrics,
  getRectOverlapArea,
  getResolvedFootprint,
  isRectInsideHull,
  sanitizeMissionConfig,
  snapToGrid,
} from './hullMath';
import {
  createOpenLoopBaselineResources,
  createRegenerativeStudyResources,
  evaluateMissionResources,
} from './resourcesEngine';
import { evaluateHabitat, getRequiredNhvPerCrew } from './ruleEngine';

export type BudgetDesignPriority = 'balanced' | 'max_volume' | 'max_shielding' | 'min_cost';

export interface BudgetSynthesisRequest {
  name?: string;
  targetBudgetM: number;
  crewSize: number;
  durationDays: number;
  gravity: GravityRegime;
  launchProvider: LaunchProviderId;
  customLaunchCostPerKgUsd?: number;
  footprintPreference?: 'auto' | FootprintPresetId;
  priority?: BudgetDesignPriority;
  hullMaterial?: HullMaterialId | 'auto';
  interiorMaterial?: InteriorMaterialId | 'auto';
  shieldingMaterial?: ShieldingMaterialId | 'auto';
  reserveDays?: number;
}

export interface BudgetDesignAlternative {
  id: string;
  badge: string;
  title: string;
  summary: string;
  eclssMode: 'open_loop' | 'regenerative';
  mission: MissionConfig;
  zones: ZoneNode[];
  report: EvaluationReport;
  stormStress: StormStressResult;
  costBreakdown: HabitatCostBreakdown;
  withinBudget: boolean;
}

export interface BudgetSynthesisResult {
  request: BudgetSynthesisRequest;
  feasibleWithinBudget: boolean;
  minimumFeasibleBudgetM: number | null;
  recommended: BudgetDesignAlternative;
  alternatives: BudgetDesignAlternative[];
  candidatesEvaluatedCount: number;
  tradeoffNotes: string[];
  disclaimer: string;
}

function clampInt(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function findNonOverlappingSlot(
  hull: HullGeometry,
  placed: ZoneNode[],
  deck: number,
  w: number,
  h: number
): { x: number; y: number } | null {
  const resolved = getResolvedFootprint(hull);
  if (!resolved.valid) return null;
  const ub = resolved.usableBounds;
  const peers = placed.filter((z) => z.deck === deck);
  const stepX = ub.width > 18 ? 0.5 : 0.25;
  const stepY = ub.depth > 14 ? 0.5 : 0.25;

  for (let y = snapToGrid(ub.minY); y <= ub.maxY - h + 1e-4; y = Number((y + stepY).toFixed(3))) {
    for (let x = snapToGrid(ub.minX); x <= ub.maxX - w + 1e-4; x = Number((x + stepX).toFixed(3))) {
      if (!isRectInsideHull(x, y, w, h, hull)) continue;
      const cand: ZoneNode = {
        id: 'cand',
        type: 'storage',
        label: 'cand',
        deck,
        x,
        y,
        width: w,
        height: h,
        rotation: 0,
        zHeight: 2.2,
      };
      const collides = peers.some((p) => getRectOverlapArea(cand, p) > 0.02);
      if (!collides) return { x, y };
    }
  }
  return null;
}

function buildRequiredZoneSeed(
  mission: MissionConfig,
  includeExtras: boolean
): ZoneNode[] {
  const { hull, crewSize, durationDays } = mission;
  const requiredTypes: ZoneType[] = [];
  const sleepRooms = Math.ceil(crewSize / 2);
  for (let i = 0; i < sleepRooms; i++) requiredTypes.push('crew_quarters');
  const hygCount = Math.ceil(crewSize / 4);
  for (let i = 0; i < hygCount; i++) requiredTypes.push('hygiene');
  requiredTypes.push('airlock', 'storm_shelter', 'eclss', 'galley', 'storage');
  if (durationDays >= 60) requiredTypes.push('medical');
  if (durationDays > 30) requiredTypes.push('exercise');
  if (includeExtras) requiredTypes.push('storage');

  const decks = Math.max(1, hull.decks);
  const assignDeck = (t: ZoneType, idx: number): number => {
    if (decks === 1) return 0;
    if (decks === 2) {
      if (t === 'exercise' || t === 'hygiene' || t === 'galley') return 1;
      if (t === 'crew_quarters' || t === 'storm_shelter' || t === 'eclss' || t === 'storage') return 0;
      return idx % 2;
    }
    if (t === 'crew_quarters' || t === 'storm_shelter') return 0;
    if (t === 'galley' || t === 'medical' || t === 'eclss' || t === 'airlock') return 1;
    if (t === 'exercise' || t === 'hygiene') return 2;
    return idx % decks;
  };

  const placed: ZoneNode[] = [];
  requiredTypes.forEach((type, idx) => {
    const cat = ZONE_CATALOG[type];
    const preferredDeck = assignDeck(type, idx);
    const sameCountBefore = requiredTypes.slice(0, idx).filter((t) => t === type).length;
    const totalOfType = requiredTypes.filter((t) => t === type).length;
    const label = totalOfType > 1 ? `${cat.label} #${sameCountBefore + 1}` : cat.label;
    // Two modeled bunks need at least 3.7 m². Keep the default size for a single bunk.
    const height = type === 'crew_quarters' && (sameCountBefore + 1) * 2 <= crewSize
      ? 2.0
      : cat.defaultHeight;

    let slot: { x: number; y: number } | null = findNonOverlappingSlot(
      hull,
      placed,
      preferredDeck,
      cat.defaultWidth,
      height
    );
    let assignedDeck = preferredDeck;

    if (!slot && decks > 1) {
      for (let d = 0; d < decks; d++) {
        slot = findNonOverlappingSlot(hull, placed, d, cat.defaultWidth, height);
        if (slot) {
          assignedDeck = d;
          break;
        }
      }
    }

    const fallback = clampZoneToHull(
      {
        id: `bud-${type}-${idx + 1}`,
        type,
        label,
        deck: assignedDeck,
        x: slot ? slot.x : 1.0,
        y: slot ? slot.y : 1.0,
        width: cat.defaultWidth,
        height,
        zHeight: Math.min(cat.defaultZHeight, (hull.deckHeight ?? 2.5) - 0.15),
        rotation: 0,
      },
      hull
    );
    placed.push(fallback);
  });

  return placed;
}

function requiredFloorAreaForCrew(crewSize: number, durationDays: number): number {
  let reqArea = Math.ceil(crewSize / 2) * 3.8 + Math.ceil(crewSize / 4) * 2.5;
  reqArea += 2.2 + 3.2 + 2.4 + 4.0 + 3.0; // airlock + storm + eclss + galley + storage
  if (durationDays >= 60) reqArea += 3.5; // medical
  if (durationDays > 30) reqArea += 3.6; // exercise
  // Add ~55% circulation corridor / acoustic buffer margin
  return reqArea * 1.55;
}

interface RawCandidateSpec {
  id: string;
  label: string;
  eclssMode: 'open_loop' | 'regenerative';
  hull: HullGeometry;
  hullMatId: HullMaterialId;
  hullShortName: string;
  intMatId: InteriorMaterialId;
  shieldMatId: ShieldingMaterialId;
  seedZones: ZoneNode[];
  quickCostM: number;
  quickScoreProxy: number;
  quickNhvPerCrew: number;
  viableSeed: boolean;
  quickShieldingGcm2: number;
}

/**
 * Deterministically synthesizes and verifies complete space habitat designs (hull geometry,
 * structural/interior/shielding materials, launch vehicle, explicit life-support resources,
 * placed functional zones, and BOM cost breakdown) against a target mission & USD budget.
 */
export function synthesizeHabitatForBudget(
  rawReq: BudgetSynthesisRequest
): BudgetSynthesisResult {
  const crewSize = clampInt(rawReq.crewSize, 2, 12, 6);
  const durationDays = clampInt(rawReq.durationDays, 7, 1000, 180);
  const reserveDays = clampInt(rawReq.reserveDays ?? 5, 0, 60, 5);
  const targetBudgetM =
    Number.isFinite(rawReq.targetBudgetM) ? Math.max(0, rawReq.targetBudgetM) : 350;
  const gravity: GravityRegime = rawReq.gravity ?? '3/8g';
  const launchProvider: LaunchProviderId = rawReq.launchProvider ?? 'commercial_heavy';
  const priority: BudgetDesignPriority = rawReq.priority ?? 'balanced';
  const reqNhvPerCrew = getRequiredNhvPerCrew(durationDays);
  const minFloorNeeded = requiredFloorAreaForCrew(crewSize, durationDays);
  const reqTotalNhvM3 = reqNhvPerCrew * crewSize;

  const hullMaterials =
    rawReq.hullMaterial && rawReq.hullMaterial !== 'auto'
      ? [HULL_MATERIALS[rawReq.hullMaterial]].filter(
          (m) => m && (!m.surfaceOnly || gravity !== '0g')
        )
      : getCompatibleHullMaterials(gravity);
  const fallbackHullMats =
    hullMaterials.length > 0 ? hullMaterials : getCompatibleHullMaterials(gravity);

  const interiorMaterials =
    rawReq.interiorMaterial && rawReq.interiorMaterial !== 'auto'
      ? [INTERIOR_MATERIALS[rawReq.interiorMaterial]].filter(Boolean)
      : Object.values(INTERIOR_MATERIALS);

  const shieldMaterials =
    rawReq.shieldingMaterial && rawReq.shieldingMaterial !== 'auto'
      ? [SHIELDING_MATERIALS[rawReq.shieldingMaterial]].filter(
          (m) => m && (!m.surfaceOnly || gravity !== '0g')
        )
      : getCompatibleShieldingMaterials(gravity);
  const fallbackShieldMats =
    shieldMaterials.length > 0 ? shieldMaterials : getCompatibleShieldingMaterials(gravity);

  const probeEclssZone: ZoneNode = {
    id: 'probe-eclss',
    type: 'eclss',
    label: 'ECLSS',
    deck: 0,
    x: 1,
    y: 1,
    width: 2,
    height: 2,
    zHeight: 2.2,
    rotation: 0,
  };
  const probeMission: MissionConfig = {
    name: 'probe', crewSize, durationDays, gravity,
    hull: { type: 'rigid_cylinder', diameter: 7, length: 12, decks: 1, wallThickness: 0.2 },
  };
  const resourceCache = new Map<string, MissionResourcesConfig>();
  const resourcesFor = (
    mode: BudgetDesignAlternative['eclssMode'], days: number
  ): MissionResourcesConfig => {
    const key = `${mode}-${days}`;
    const cached = resourceCache.get(key);
    if (cached) return cached;
    const resources = mode === 'open_loop'
      ? createOpenLoopBaselineResources(crewSize, durationDays, {
          reserveDays: days,
          includeMinimalHygieneFlush: durationDays >= 30,
        })
      : createRegenerativeStudyResources(crewSize, durationDays, { reserveDays: days });
    const balance = evaluateMissionResources({ ...probeMission, resources }, [probeEclssZone]);
    const water = balance.subsystems.potableWater;
    if (water.shortfallKg > 0 || !water.reserveMet) {
      resources.storedPotableWaterKg += Math.ceil(100 * (
        water.shortfallKg + Math.max(0, water.reserveRequiredKg - water.endingInventoryKg)
      )) / 100 + 0.01;
    }
    resourceCache.set(key, resources);
    return resources;
  };

  const eclssConfigs = (['open_loop', 'regenerative'] as const).map((mode) => {
    const res = resourcesFor(mode, 0);
    const balance = evaluateMissionResources({ ...probeMission, resources: res }, [probeEclssZone]);
    const consumablesMassKg = balance.carriedConsumablesMassKg;
    const eclssHardwareFactorKg =
      res.co2RemovalCapacityKgPerDay * 32 +
      res.o2GenerationCapacityKgPerDay * 45 +
      res.waterProcessingCapacityKgPerDay * 18 +
      res.availableEclssPowerKw * 48;
    const eclssCostM = (eclssHardwareFactorKg * 6800 + consumablesMassKg * 420) / 1_000_000;
    return { mode, consumablesMassKg, eclssCostM, adequate: balance.status === 'adequate' };
  });

  const customLaunchCostPerKgUsd = typeof rawReq.customLaunchCostPerKgUsd === 'number' &&
    Number.isFinite(rawReq.customLaunchCostPerKgUsd)
    ? clampInt(rawReq.customLaunchCostPerKgUsd, 100, 100000, 5000)
    : undefined;
  const launchPerKg = getLaunchCostPerKg(gravity, {
    hullMaterial: 'al_li_2195',
    interiorMaterial: 'al_isogrid',
    shieldingMaterial: 'hdpe_polyethylene',
    launchProvider,
    customLaunchCostPerKgUsd,
  });

  // Build hull sizing options (compact minimum-viable, balanced, spacious)
  const deckOptions: number[] =
    crewSize <= 4 && durationDays <= 90 ? [1, 2] : crewSize >= 6 || durationDays >= 180 ? [2, 3] : [1, 2, 3];

  const resolveFootprint = (
    hullMatPreferred: HullMaterialId,
    pref: 'auto' | FootprintPresetId | undefined
  ): { hullType: HullGeometry['type']; footprintPreset: FootprintPresetId } => {
    const baseType = HULL_MATERIALS[hullMatPreferred].preferredHullType;
    if (!pref || pref === 'auto') {
      if (baseType === 'surface_dome') {
        return { hullType: 'surface_dome', footprintPreset: 'circle' };
      }
      if (baseType === 'inflatable') {
        return { hullType: 'inflatable', footprintPreset: 'rounded_rectangle' };
      }
      return { hullType: 'rigid_cylinder', footprintPreset: 'rectangle' };
    }
    if (pref === 'custom_polygon') {
      return { hullType: baseType, footprintPreset: 'rounded_rectangle' };
    }
    return {
      hullType: baseType === 'surface_dome' && pref !== 'circle' ? 'rigid_cylinder' : baseType,
      footprintPreset: pref,
    };
  };

  const preScreened: RawCandidateSpec[] = [];
  let seq = 0;

  for (const hullMat of fallbackHullMats) {
    const { hullType, footprintPreset } = resolveFootprint(
      hullMat.id,
      rawReq.footprintPreference
    );

    for (const decks of deckOptions) {
      const targetUsablePerDeck = Math.max(26, minFloorNeeded / decks);
      // Scale up slightly to meet NHV (innerHeight * area * decks * (1 - equipFrac)) >= reqTotalNhvM3
      const deckHeight = 2.55;
      const nhvFloorPerDeck = (reqTotalNhvM3 / 0.72) / (decks * (deckHeight - 0.12));

      const scaleFactors = [0.82, 0.92, 1.05, 1.24, 1.48];
      for (const sf of scaleFactors) {
        const desiredUsableArea = Math.max(targetUsablePerDeck, nhvFloorPerDeck * 0.96) * sf;
        const wallT = hullMat.id === 'sintered_regolith' ? 0.3 : 0.2;
        const aspect =
          footprintPreset === 'circle' || footprintPreset === 'regular_polygon' || hullType === 'surface_dome'
            ? 1.0
            : footprintPreset === 'l_shape' || footprintPreset === 't_shape'
              ? 1.65
              : 1.9;
        const shapeEff =
          footprintPreset === 'circle' || footprintPreset === 'ellipse'
            ? 0.785
            : footprintPreset === 'l_shape' || footprintPreset === 't_shape'
              ? 0.72
              : footprintPreset === 'regular_polygon'
                ? 0.82
                : 0.96;

        const innerW = Math.sqrt((desiredUsableArea / shapeEff) * aspect);
        const innerD = Math.sqrt(desiredUsableArea / shapeEff / aspect);
        const length = Math.max(6.5, Math.min(28, snapToGrid(innerW + wallT * 2)));
        const diameter = Math.max(5.0, Math.min(22, snapToGrid(innerD + wallT * 2)));

        const hull: HullGeometry = {
          type: hullType,
          length: hullType === 'surface_dome' && footprintPreset === 'circle' ? diameter : length,
          diameter,
          decks,
          wallThickness: wallT,
          deckHeight,
          totalHeight: Number((decks * deckHeight).toFixed(2)),
          footprintPreset,
          ...(footprintPreset === 'rounded_rectangle'
            ? { shapeConfig: { cornerRadiusM: Math.min(1.4, diameter * 0.2) } }
            : {}),
          ...(footprintPreset === 'regular_polygon'
            ? { shapeConfig: { polygonSides: 8 } }
            : {}),
          ...(footprintPreset === 'l_shape' || footprintPreset === 't_shape'
            ? { shapeConfig: { wingRatio: 0.45 } }
            : {}),
        };

        const fp = getResolvedFootprint(hull);
        if (!fp.valid) continue;

        const seedMissionBase: MissionConfig = {
          name: `${crewSize}P ${durationDays}d ${hullMat.shortName}`,
          crewSize,
          durationDays,
          gravity,
          hull,
        };
        const seedZones = buildRequiredZoneSeed(seedMissionBase, sf >= 1.2);
        const baseMetrics = computeHullMetrics(seedMissionBase, seedZones);
        let baseOutfittingMassKg = 0;
        for (const z of seedZones) {
          const cat = getZoneEffectiveCatalog(z);
          baseOutfittingMassKg +=
            Math.max(0, z.width * z.height * z.zHeight) * cat.massDensityKgPerM3 * 0.38;
        }
        const innerVolume = baseMetrics.grossVolumeM3 - baseMetrics.structureVolumeM3;
        const availableVolume = innerVolume * (hullType === 'surface_dome' ? 0.86 : 0.9);
        const quickNhv = (availableVolume - baseMetrics.equipmentVolumeM3) / crewSize;
        const viableGeometry = Number(quickNhv.toFixed(1)) >= reqNhvPerCrew &&
          seedZones.every((z, index) =>
            isRectInsideHull(z.x, z.y, z.width, z.height, hull) &&
            seedZones.slice(0, index).every((peer) =>
              peer.deck !== z.deck || getRectOverlapArea(z, peer) <= 0.02)
          );
        const structMassKg =
          baseMetrics.structureVolumeM3 * hullMat.effectiveShellDensityKgPerM3;
        const launchedStructKg = structMassKg * hullMat.launchMassFraction;
        const structFabM = (structMassKg * hullMat.fabCostUsdPerKg) / 1_000_000;

        for (const intMat of interiorMaterials) {
          const intMassKg = baseOutfittingMassKg * intMat.massFactor;
          const intFabM = (intMassKg * intMat.fabCostUsdPerKg) / 1_000_000;

          for (const shieldMat of fallbackShieldMats) {
            const shieldMassKg =
              baseMetrics.usableFootprintAreaM2 * hull.decks * shieldMat.massPerM2FloorKg;
            const launchedShieldKg = shieldMassKg * shieldMat.launchMassFraction;
            const shieldFabM = (shieldMassKg * shieldMat.fabCostUsdPerKg) / 1_000_000;
            const quickShieldingGcm2 =
              hullMat.radiationBaseGcm2 + shieldMat.extraGcm2;

            for (const eclss of eclssConfigs) {
              seq++;
              const launchedTotalKg =
                launchedStructKg + intMassKg + launchedShieldKg + eclss.consumablesMassKg;
              const launchCostM = (launchedTotalKg * launchPerKg) / 1_000_000;
              const fabAndHwM = structFabM + intFabM + shieldFabM + eclss.eclssCostM;
              const quickCostM = (fabAndHwM + launchCostM) * 1.15;

              // Fast proxy utility combining budget margin, NHV adequacy, and shielding
              const overBudgetPenalty =
                quickCostM > targetBudgetM ? (quickCostM - targetBudgetM) * 4 : 0;
              const nhvBonus = Math.min(30, quickNhv) * (priority === 'max_volume' ? 2.5 : 1.0);
              const shieldBonus =
                quickShieldingGcm2 * (priority === 'max_shielding' ? 4.0 : 1.1);
              const costBonus =
                -quickCostM * (priority === 'min_cost' ? 0.5 : 0.08);
              const quickScoreProxy =
                nhvBonus + shieldBonus + costBonus + intMat.acousticBonusDb * 2 - overBudgetPenalty;

              preScreened.push({
                id: `cand-${seq}`,
                label: `${hullMat.shortName} + ${intMat.shortName} + ${shieldMat.shortName} (${decks}D ${eclss.mode === 'regenerative' ? 'Regen' : 'Open'})`,
                eclssMode: eclss.mode,
                hull,
                hullMatId: hullMat.id,
                hullShortName: hullMat.shortName,
                intMatId: intMat.id,
                shieldMatId: shieldMat.id,
                seedZones,
                quickCostM,
                quickScoreProxy,
                quickNhvPerCrew: quickNhv,
                viableSeed: viableGeometry && eclss.adequate,
                quickShieldingGcm2,
              });
            }
          }
        }
      }
    }
  }

  const viableSeeds = preScreened.filter((spec) => spec.viableSeed);
  const screened = viableSeeds.length > 0 ? viableSeeds : preScreened;
  const byCheapest = [...screened].sort((a, b) => a.quickCostM - b.quickCostM);
  const affordable = screened.filter((spec) => spec.quickCostM <= targetBudgetM);
  const ranked = [...affordable].sort((a, b) => b.quickScoreProxy - a.quickScoreProxy);
  const bestVolume = [...affordable].sort((a, b) => b.quickNhvPerCrew - a.quickNhvPerCrew)[0];
  const bestShielding = [...affordable].sort((a, b) => b.quickShieldingGcm2 - a.quickShieldingGcm2)[0];
  const shortlist = [...new Set([byCheapest[0], ranked[0], bestVolume, bestShielding])].filter(Boolean);

  const x10Telemetry = getStormPreset('extreme_x10');

  const evaluateCandidate = (cand: RawCandidateSpec): BudgetDesignAlternative => {
    const materials: HabitatMaterialsConfig = {
      hullMaterial: cand.hullMatId,
      interiorMaterial: cand.intMatId,
      shieldingMaterial: cand.shieldMatId,
      launchProvider,
      customLaunchCostPerKgUsd,
      targetBudgetM,
    };
    const mission = sanitizeMissionConfig({
      name:
        rawReq.name?.trim() ||
        `${crewSize}P ${durationDays}d ${cand.hullShortName} ($${targetBudgetM}M)`,
      crewSize,
      durationDays,
      gravity,
      hull: cand.hull,
      resources: resourcesFor(cand.eclssMode, 0),
      materials,
    });
    const seedReport = evaluateHabitat(mission, cand.seedZones);
    let zones = cand.seedZones;
    let report = seedReport;
    if (isViable(seedReport) && seedReport.costBreakdown.totalProgramCostM <= targetBudgetM) {
      const opt = autoOptimizeLayout(mission, zones, 12);
      if (isViable(opt.afterReport) &&
          opt.afterReport.costBreakdown.totalProgramCostM <= seedReport.costBreakdown.totalProgramCostM) {
        zones = opt.zones;
        report = opt.afterReport;
      }
    }
    const stormStress = evaluateStormShelterStress(
      mission,
      zones,
      report,
      x10Telemetry
    );
    const totalCostM = report.costBreakdown.totalProgramCostM;
    const withinBudget = totalCostM <= targetBudgetM;

    return {
      id: cand.id,
      badge: withinBudget ? 'Within Budget' : 'Over Budget',
      title: cand.label,
      summary: `${mission.hull.length}×${mission.hull.diameter}m ${mission.hull.decks}D • Score ${report.score}/100 • NHV ${report.nhvPerCrewM3} m³/CM • ${stormStress.shieldingArealDensityGcm2} g/cm²`,
      eclssMode: cand.eclssMode,
      mission,
      zones,
      report,
      stormStress,
      costBreakdown: report.costBreakdown,
      withinBudget,
    };
  };

  function isViable(report: EvaluationReport): boolean {
    return report.geometryValid &&
      report.nhvPerCrewM3 >= reqNhvPerCrew &&
      report.resources.status === 'adequate' &&
      !report.violations.some((v) => v.id === 'geom-overlap' || v.id === 'geom-oob');
  }

  const evaluated = shortlist.map(evaluateCandidate);
  const validDesigns = evaluated.filter((d) => isViable(d.report));
  const fittingDesigns = validDesigns.filter((d) => d.withinBudget);
  const minimumFeasibleBudgetM = validDesigns.length
    ? Math.min(...validDesigns.map((d) => d.costBreakdown.totalProgramCostM))
    : null;
  const feasibleWithinBudget = fittingDesigns.length > 0;

  // Start with full mission supplies. Allocate as many additional reserve days as
  // the finalized shell, outfitting, launch and life-support costs can support.
  const pool = feasibleWithinBudget
    ? fittingDesigns.map((design) => {
        let low = 0;
        let high = reserveDays;
        while (low < high) {
          const days = Math.ceil((low + high) / 2);
          const mission = { ...design.mission, resources: resourcesFor(design.eclssMode, days) };
          const cost = computeHullMetrics(mission, design.zones).costBreakdown;
          if (cost.totalProgramCostM <= targetBudgetM && evaluateMissionResources(mission, design.zones).status === 'adequate') low = days;
          else high = days - 1;
        }
        if (low === 0) return design;
        const mission = { ...design.mission, resources: resourcesFor(design.eclssMode, low) };
        const report = evaluateHabitat(mission, design.zones);
        return {
          ...design, mission, report, costBreakdown: report.costBreakdown,
          stormStress: evaluateStormShelterStress(mission, design.zones, report, x10Telemetry),
        };
      })
    : validDesigns.length > 0 ? validDesigns : evaluated;

  const rankCandidate = (d: BudgetDesignAlternative): number => {
    const reserveBonus = (d.mission.resources?.emergencyReserveDays ?? 0) * 0.3;
    const priorityScore =
      priority === 'min_cost'
        ? -d.costBreakdown.totalProgramCostM * 0.6 + d.report.score * 0.4
        : priority === 'max_volume'
          ? d.report.nhvPerCrewM3 * 2.0 + d.report.score * 0.6
          : priority === 'max_shielding'
            ? d.stormStress.shieldingArealDensityGcm2 * 3.0 + d.report.score * 0.6
            : d.report.score * 1.1 +
              Math.min(25, d.report.nhvPerCrewM3) * 0.8 +
              d.stormStress.shieldingArealDensityGcm2 * 0.6 -
              d.costBreakdown.totalProgramCostM * 0.03;
    return priorityScore + reserveBonus;
  };

  const sortedByRank = [...pool].sort((a, b) => rankCandidate(b) - rankCandidate(a));
  const sortedByCost = [...pool].sort(
    (a, b) => a.costBreakdown.totalProgramCostM - b.costBreakdown.totalProgramCostM
  );
  const sortedByShield = [...pool].sort(
    (a, b) =>
      b.stormStress.shieldingArealDensityGcm2 - a.stormStress.shieldingArealDensityGcm2
  );

  const recommended = {
    ...(feasibleWithinBudget ? sortedByRank[0] : sortedByCost[0]),
    badge: feasibleWithinBudget ? 'Recommended Fit' : 'Cost Estimate',
  };

  const alternatives: BudgetDesignAlternative[] = [recommended];
  const cheapest = sortedByCost[0];
  if (cheapest && cheapest.id !== recommended.id) {
    alternatives.push({
      ...cheapest,
      badge: 'Lowest Total Cost',
    });
  }
  const bestShield = sortedByShield[0];
  if (
    bestShield &&
    bestShield.id !== recommended.id &&
    bestShield.id !== cheapest?.id
  ) {
    alternatives.push({
      ...bestShield,
      badge: 'Highest Shielding',
    });
  }

  // Actionable engineering trade-off explanations
  const tradeoffNotes: string[] = [];
  const recMat = recommended.mission.materials;
  if (recMat) {
    const hullM = HULL_MATERIALS[recMat.hullMaterial];
    const intM = INTERIOR_MATERIALS[recMat.interiorMaterial];
    const shM = SHIELDING_MATERIALS[recMat.shieldingMaterial];
    tradeoffNotes.push(
      `Materials: ${hullM.name} shell + ${intM.shortName} (+${intM.acousticBonusDb} dB) + ${shM.shortName} (${recommended.stormStress.shieldingArealDensityGcm2} g/cm² total storm shielding).`
    );
  }
  tradeoffNotes.push(
    `Life-support model (${recommended.eclssMode === 'regenerative' ? 'Regenerative ECLSS' : 'Open-Loop Table 1 Baseline'}): carries ${recommended.report.resources.carriedConsumablesMassKg.toFixed(0)} kg consumables and supports full ${recommended.report.resources.modeledSupportedDays}d endurance.`
  );
  if (!feasibleWithinBudget && minimumFeasibleBudgetM !== null) {
    const currentPerKg = getLaunchCostPerKg(gravity, {
      hullMaterial: 'al_li_2195',
      interiorMaterial: 'al_isogrid',
      shieldingMaterial: 'hdpe_polyethylene',
      launchProvider,
      customLaunchCostPerKgUsd,
    });
    const superHeavyPerKg = LAUNCH_PROVIDERS.super_heavy_reusable.costPerKgByGravity[gravity];
    const leverMsg =
      currentPerKg > superHeavyPerKg
        ? ` Switching Launch Provider to Super-Heavy Reusable ($${superHeavyPerKg.toLocaleString()}/kg) or shortening reserve/mission duration lowers total mass cost.`
        : gravity !== '0g'
          ? ' Consider ISRU Sintered Regolith + Regolith Berm, shorter duration, or fewer crew to reduce Earth-launched mass.'
          : ' Consider Kevlar/Vectran inflatable softgoods or shorter open-loop mission duration.';
    tradeoffNotes.push(
      `Target $${targetBudgetM}M is below the minimum modeled budget of $${minimumFeasibleBudgetM}M.${leverMsg}`
    );
  }

  return {
    request: { ...rawReq, targetBudgetM, crewSize, durationDays, gravity, launchProvider },
    feasibleWithinBudget,
    minimumFeasibleBudgetM,
    recommended,
    alternatives,
    candidatesEvaluatedCount: preScreened.length,
    tradeoffNotes,
    disclaimer: COST_BASIS_DISCLAIMER,
  };
}
