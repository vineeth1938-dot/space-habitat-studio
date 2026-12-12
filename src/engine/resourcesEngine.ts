import { ENGINEERING_REFERENCES_BY_ID } from '../data/engineeringReferences';
import {
  MissionConfig,
  MissionResourceReport,
  MissionResourcesConfig,
  ResourceAdequacyStatus,
  ResourceWarning,
  SubsystemEnduranceSummary,
  ZoneNode,
} from '../types/habitat';

/**
 * NASA NTRS 20160005782 Table 1 (Jones, H. W., 2012, NASA Ames Research Center):
 * Minimum study baseline rates per crewmember per day (kg/CM-d).
 * Note: Table 1 also lists optional minimal urine flush water (0.50 kg/CM-d)
 * and minimal wash water (1.29 kg/CM-d), totaling 1.79 kg/CM-d hygiene/flush.
 */
export const NTRS_20160005782_TABLE1_RATES = {
  o2KgPerCmDay: 0.84,
  dryFoodKgPerCmDay: 0.62,
  drinkingFoodWaterKgPerCmDay: 3.52,
  hygieneFlushWaterKgPerCmDay: 0.0,
  co2KgPerCmDay: 1.0,
} as const;

export const NTRS_TABLE1_MINIMAL_HYGIENE_FLUSH_KG_CM_D = 1.79; // 0.50 urine flush + 1.29 wash water

/**
 * Stoichiometric mass of liquid water required per kg O2 produced via electrolysis (2 H2O -> O2 + 2 H2).
 * Molar masses: 2 * 18.01528 / 31.9988 = 1.1259985 kg H2O / kg O2.
 */
export const WATER_KG_PER_KG_O2_ELECTROLYSIS = 36.03056 / 31.9988;

/** Studio planning heuristic for O2 electrolysis power draw (kW per kg O2/day). */
export const DEFAULT_O2_GEN_POWER_KW_PER_KG_DAY = 0.35;

export const MAX_WATER_RECOVERY_EFFICIENCY = 0.98;

function roundKg(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Number(v.toFixed(3));
}

function roundDays(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Number(v.toFixed(2));
}

function finiteOrNaN(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN;
}

export function createOpenLoopBaselineResources(
  crewSize: number,
  durationDays: number,
  options?: { includeMinimalHygieneFlush?: boolean; reserveDays?: number }
): MissionResourcesConfig {
  const safeCrew = Math.max(1, Math.round(crewSize));
  const safeDays = Math.max(1, Math.round(durationDays));
  const hygieneRate = options?.includeMinimalHygieneFlush
    ? NTRS_TABLE1_MINIMAL_HYGIENE_FLUSH_KG_CM_D
    : 0;
  const reserveDays = Math.max(0, options?.reserveDays ?? 0);
  const totalDaysWithReserve = safeDays + reserveDays;

  return {
    configured: true,
    o2KgPerCmDay: NTRS_20160005782_TABLE1_RATES.o2KgPerCmDay,
    dryFoodKgPerCmDay: NTRS_20160005782_TABLE1_RATES.dryFoodKgPerCmDay,
    drinkingFoodWaterKgPerCmDay: NTRS_20160005782_TABLE1_RATES.drinkingFoodWaterKgPerCmDay,
    hygieneFlushWaterKgPerCmDay: hygieneRate,
    co2KgPerCmDay: NTRS_20160005782_TABLE1_RATES.co2KgPerCmDay,
    storedOxygenKg: roundKg(safeCrew * totalDaysWithReserve * NTRS_20160005782_TABLE1_RATES.o2KgPerCmDay),
    storedPotableWaterKg: roundKg(
      safeCrew *
        totalDaysWithReserve *
        (NTRS_20160005782_TABLE1_RATES.drinkingFoodWaterKgPerCmDay + hygieneRate)
    ),
    storedDryFoodKg: roundKg(
      safeCrew * totalDaysWithReserve * NTRS_20160005782_TABLE1_RATES.dryFoodKgPerCmDay
    ),
    o2GenerationCapacityKgPerDay: 0,
    o2GenerationAvailability: 1,
    o2GenerationPowerKwPerKgDay: DEFAULT_O2_GEN_POWER_KW_PER_KG_DAY,
    co2RemovalCapacityKgPerDay: roundKg(safeCrew * NTRS_20160005782_TABLE1_RATES.co2KgPerCmDay),
    co2RemovalAvailability: 1,
    co2RemovalPowerKw: 0.45,
    wastewaterCollectionFraction: 0,
    waterRecoveryEfficiency: 0,
    waterProcessingCapacityKgPerDay: 0,
    waterProcessingAvailability: 1,
    waterProcessingPowerKw: 0,
    availableEclssPowerKw: 2.0,
    emergencyReserveDays: reserveDays,
    plannedOutageDays: 0,
    resupplyEvents: [],
  };
}

export function createRegenerativeStudyResources(
  crewSize: number,
  durationDays: number,
  options?: { reserveDays?: number }
): MissionResourcesConfig {
  const safeCrew = Math.max(1, Math.round(crewSize));
  const safeDays = Math.max(1, Math.round(durationDays));
  const reserveDays = Math.max(0, options?.reserveDays ?? 5);
  const hygieneRate = NTRS_TABLE1_MINIMAL_HYGIENE_FLUSH_KG_CM_D;

  const dailyO2 = safeCrew * NTRS_20160005782_TABLE1_RATES.o2KgPerCmDay;
  const dailyWater =
    safeCrew * (NTRS_20160005782_TABLE1_RATES.drinkingFoodWaterKgPerCmDay + hygieneRate);
  const dailyFood = safeCrew * NTRS_20160005782_TABLE1_RATES.dryFoodKgPerCmDay;

  // Modest explicitly configured closed-loop assumptions (NEVER defaulted to 98% recovery!)
  const collectionFraction = 0.85;
  const recoveryEff = 0.85;
  const recoveredPerDay = dailyWater * collectionFraction * recoveryEff;
  const netDailyWater = Math.max(0.5, dailyWater - recoveredPerDay);
  const electrolysisWaterPerDay = dailyO2 * WATER_KG_PER_KG_O2_ELECTROLYSIS;

  return {
    configured: true,
    o2KgPerCmDay: NTRS_20160005782_TABLE1_RATES.o2KgPerCmDay,
    dryFoodKgPerCmDay: NTRS_20160005782_TABLE1_RATES.dryFoodKgPerCmDay,
    drinkingFoodWaterKgPerCmDay: NTRS_20160005782_TABLE1_RATES.drinkingFoodWaterKgPerCmDay,
    hygieneFlushWaterKgPerCmDay: hygieneRate,
    co2KgPerCmDay: NTRS_20160005782_TABLE1_RATES.co2KgPerCmDay,
    // Store reserve O2 for 5 days + small startup cushion
    storedOxygenKg: roundKg(dailyO2 * (reserveDays + 2)),
    // Store net potable water makeup + electrolysis water + reserve (+0.5 kg ullage margin)
    storedPotableWaterKg: roundKg(
      (netDailyWater + electrolysisWaterPerDay) * safeDays + dailyWater * reserveDays + 0.5
    ),
    storedDryFoodKg: roundKg(dailyFood * (safeDays + reserveDays) + 0.25),
    o2GenerationCapacityKgPerDay: roundKg(dailyO2 * 1.15),
    o2GenerationAvailability: 0.95,
    o2GenerationPowerKwPerKgDay: DEFAULT_O2_GEN_POWER_KW_PER_KG_DAY,
    co2RemovalCapacityKgPerDay: roundKg(safeCrew * NTRS_20160005782_TABLE1_RATES.co2KgPerCmDay * 1.25),
    co2RemovalAvailability: 0.98,
    co2RemovalPowerKw: 0.9,
    wastewaterCollectionFraction: collectionFraction,
    waterRecoveryEfficiency: recoveryEff,
    waterProcessingCapacityKgPerDay: roundKg(dailyWater * 1.1),
    waterProcessingAvailability: 0.95,
    waterProcessingPowerKw: 0.85,
    availableEclssPowerKw: roundKg(0.9 + 0.85 + dailyO2 * DEFAULT_O2_GEN_POWER_KW_PER_KG_DAY * 1.2),
    emergencyReserveDays: reserveDays,
    plannedOutageDays: 0,
    resupplyEvents: [],
  };
}

function makeUnassessedReport(mission: MissionConfig): MissionResourceReport {
  const emptySub = (
    subsystem: SubsystemEnduranceSummary['subsystem'],
    label: string
  ): SubsystemEnduranceSummary => ({
    subsystem,
    label,
    dailyGrossDemandKg: 0,
    dailyRecoveredOrGeneratedKg: 0,
    dailyNetDrawKg: 0,
    missionTotalDemandKg: 0,
    initialStoredKg: 0,
    resuppliedKg: 0,
    endingInventoryKg: 0,
    reserveRequiredKg: 0,
    reserveMet: false,
    shortfallKg: 0,
    depletionDay: null,
    supportedDays: 0,
    capacityKgPerDay: 0,
    effectiveCapacityKgPerDay: 0,
    capacityDeficitKgPerDay: 0,
  });

  const lumpedConsumables = roundKg(mission.crewSize * mission.durationDays * 4.2);

  return {
    status: 'not_assessed',
    assessed: false,
    configured: false,
    missionDays: mission.durationDays,
    crewSize: mission.crewSize,
    modeledSupportedDays: 0,
    limitingSubsystem: 'Not Assessed',
    reservesMet: false,
    co2RemovalAdequate: false,
    o2WaterFeedTotalKg: 0,
    recoveredWaterTotalKg: 0,
    powerDemandKw: 0,
    availableEclssPowerKw: 0,
    powerLimited: false,
    initialCarriedConsumablesMassKg: lumpedConsumables,
    resuppliedConsumablesMassKg: 0,
    carriedConsumablesMassKg: lumpedConsumables,
    consumablesMassBasis: 'legacy_lumped_estimate',
    subsystems: {
      oxygen: emptySub('oxygen', 'Oxygen (O2)'),
      potableWater: emptySub('potable_water', 'Potable Water'),
      dryFood: emptySub('dry_food', 'Dry Food Solids'),
      co2Removal: emptySub('co2_removal', 'CO2 Removal'),
    },
    warnings: [
      {
        id: 'resources-not-assessed',
        severity: 'INFO',
        subsystem: 'Mission Resources',
        title: 'Resource Sufficiency Not Assessed',
        detail:
          'This layout has no explicit life-support resource configuration. Mass uses legacy lumped allowance (crew × days × 4.2 kg); layout score does not imply life-support endurance.',
      },
    ],
    unmodeledDependencies: [
      'Explicit air, potable water, food inventories & life-support hardware capacities not configured yet.',
    ],
    assumptions: [],
    references: [ENGINEERING_REFERENCES_BY_ID['ntrs-20160005782-table1']],
  };
}

export function evaluateMissionResources(
  mission: MissionConfig,
  zones?: ZoneNode[]
): MissionResourceReport {
  const cfg = mission.resources;
  if (!cfg || !cfg.configured) {
    return makeUnassessedReport(mission);
  }

  const crewSize = Math.max(1, Number.isFinite(mission.crewSize) ? mission.crewSize : 1);
  const missionDays = Math.max(1, Math.round(Number.isFinite(mission.durationDays) ? mission.durationDays : 1));

  // Validate required numeric configuration fields for finiteness and non-negativity
  const numericFields: Array<[string, number, boolean]> = [
    ['O2 rate (kg/CM-d)', cfg.o2KgPerCmDay, false],
    ['Dry food rate (kg/CM-d)', cfg.dryFoodKgPerCmDay, false],
    ['Drinking/food water rate (kg/CM-d)', cfg.drinkingFoodWaterKgPerCmDay, false],
    ['Hygiene/flush water rate (kg/CM-d)', cfg.hygieneFlushWaterKgPerCmDay, false],
    ['CO2 rate (kg/CM-d)', cfg.co2KgPerCmDay, false],
    ['Stored O2 (kg)', cfg.storedOxygenKg, false],
    ['Stored potable water (kg)', cfg.storedPotableWaterKg, false],
    ['Stored dry food (kg)', cfg.storedDryFoodKg, false],
    ['O2 generation capacity (kg/d)', cfg.o2GenerationCapacityKgPerDay, false],
    ['CO2 removal capacity (kg/d)', cfg.co2RemovalCapacityKgPerDay, false],
    ['Water processing capacity (kg/d)', cfg.waterProcessingCapacityKgPerDay, false],
    ['Available ECLSS power (kW)', cfg.availableEclssPowerKw, false],
    ['Emergency reserve days', cfg.emergencyReserveDays, false],
  ];

  const invalidWarnings: ResourceWarning[] = [];
  for (const [label, raw] of numericFields) {
    const n = finiteOrNaN(raw);
    if (!Number.isFinite(n) || n < 0) {
      invalidWarnings.push({
        id: `incomplete-${label}`,
        severity: 'CRITICAL',
        subsystem: 'Configuration',
        title: `Invalid or missing ${label}`,
        detail: `${label} must be a finite number ≥ 0.`,
      });
    }
  }

  if (invalidWarnings.length > 0) {
    const base = makeUnassessedReport(mission);
    return {
      ...base,
      status: 'incomplete',
      assessed: false,
      configured: true,
      limitingSubsystem: 'Incomplete Configuration',
      warnings: invalidWarnings,
    };
  }

  const o2Rate = cfg.o2KgPerCmDay;
  const foodRate = cfg.dryFoodKgPerCmDay;
  const drinkWaterRate = cfg.drinkingFoodWaterKgPerCmDay;
  const hygieneWaterRate = cfg.hygieneFlushWaterKgPerCmDay;
  const co2Rate = cfg.co2KgPerCmDay;

  const dailyO2Demand = roundKg(crewSize * o2Rate);
  const dailyFoodDemand = roundKg(crewSize * foodRate);
  const dailyDrinkWater = roundKg(crewSize * drinkWaterRate);
  const dailyHygieneWater = roundKg(crewSize * hygieneWaterRate);
  const dailyWaterDemand = roundKg(dailyDrinkWater + dailyHygieneWater);
  const dailyCo2Demand = roundKg(crewSize * co2Rate);

  const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
  const o2GenAvail = clamp01(cfg.o2GenerationAvailability);
  const co2Avail = clamp01(cfg.co2RemovalAvailability);
  const waterProcAvail = clamp01(cfg.waterProcessingAvailability);
  const collectionFrac = clamp01(cfg.wastewaterCollectionFraction);
  const recoveryEff = Math.max(
    0,
    Math.min(MAX_WATER_RECOVERY_EFFICIENCY, Number.isFinite(cfg.waterRecoveryEfficiency) ? cfg.waterRecoveryEfficiency : 0)
  );

  // Power budgeting on active days: 1. CO2 removal -> 2. Water processing -> 3. O2 electrolysis
  let remainingPowerKw = Math.max(0, cfg.availableEclssPowerKw);
  const co2PowerNeed = cfg.co2RemovalCapacityKgPerDay > 0 ? Math.max(0, cfg.co2RemovalPowerKw) : 0;
  const co2PowerScale =
    co2PowerNeed > 0 ? Math.min(1, remainingPowerKw / co2PowerNeed) : 1;
  remainingPowerKw = Math.max(0, remainingPowerKw - co2PowerNeed * co2PowerScale);

  const waterProcActive =
    cfg.waterProcessingCapacityKgPerDay > 0 && collectionFrac > 0 && recoveryEff > 0;
  const waterPowerNeed = waterProcActive ? Math.max(0, cfg.waterProcessingPowerKw) : 0;
  const waterPowerScale =
    waterPowerNeed > 0 ? Math.min(1, remainingPowerKw / waterPowerNeed) : 1;
  remainingPowerKw = Math.max(0, remainingPowerKw - waterPowerNeed * waterPowerScale);

  const o2PowerPerKg = Math.max(0, cfg.o2GenerationPowerKwPerKgDay);
  const o2PowerRequested =
    cfg.o2GenerationCapacityKgPerDay > 0 ? cfg.o2GenerationCapacityKgPerDay * o2PowerPerKg : 0;
  const maxO2ByPower =
    cfg.o2GenerationCapacityKgPerDay <= 0
      ? 0
      : o2PowerPerKg > 0
        ? remainingPowerKw / o2PowerPerKg
        : cfg.o2GenerationCapacityKgPerDay;

  const totalPowerRequested = roundKg(co2PowerNeed + waterPowerNeed + o2PowerRequested);
  const powerLimited =
    totalPowerRequested > cfg.availableEclssPowerKw + 1e-6 &&
    (co2PowerScale < 0.999 || waterPowerScale < 0.999 || maxO2ByPower < cfg.o2GenerationCapacityKgPerDay * o2GenAvail - 1e-4);

  const effectiveCo2CapActive = cfg.co2RemovalCapacityKgPerDay * co2Avail * co2PowerScale;
  const effectiveWaterProcCapActive =
    cfg.waterProcessingCapacityKgPerDay * waterProcAvail * waterPowerScale;
  const effectiveO2GenCapActive = Math.min(
    cfg.o2GenerationCapacityKgPerDay * o2GenAvail,
    maxO2ByPower
  );

  // Outage scheduling (contiguous block in middle of mission or covering from day 1 if full duration)
  const outageDays = Math.min(missionDays, Math.max(0, Math.round(cfg.plannedOutageDays)));
  const outageStart =
    outageDays > 0 ? Math.max(1, Math.floor((missionDays - outageDays) / 2) + 1) : -1;
  const outageEnd = outageDays > 0 ? outageStart + outageDays - 1 : -1;

  // Map resupply events within valid mission days
  const resupplyByDay = new Map<number, { o2: number; water: number; food: number }>();
  let resuppliedO2Total = 0;
  let resuppliedWaterTotal = 0;
  let resuppliedFoodTotal = 0;
  for (const ev of cfg.resupplyEvents ?? []) {
    if (!ev || !Number.isFinite(ev.day)) continue;
    const d = Math.round(ev.day);
    if (d < 1 || d > missionDays) continue;
    const o2 = Math.max(0, Number.isFinite(ev.oxygenKg) ? ev.oxygenKg : 0);
    const w = Math.max(0, Number.isFinite(ev.potableWaterKg) ? ev.potableWaterKg : 0);
    const f = Math.max(0, Number.isFinite(ev.dryFoodKg) ? ev.dryFoodKg : 0);
    const prev = resupplyByDay.get(d) ?? { o2: 0, water: 0, food: 0 };
    resupplyByDay.set(d, {
      o2: prev.o2 + o2,
      water: prev.water + w,
      food: prev.food + f,
    });
    resuppliedO2Total += o2;
    resuppliedWaterTotal += w;
    resuppliedFoodTotal += f;
  }

  let o2Tank = Math.max(0, cfg.storedOxygenKg);
  let waterTank = Math.max(0, cfg.storedPotableWaterKg);
  let foodTank = Math.max(0, cfg.storedDryFoodKg);

  let o2Shortfall = 0;
  let waterShortfall = 0;
  let foodShortfall = 0;
  let co2ShortfallTotal = 0;

  let o2DepletionDay: number | null = null;
  let waterDepletionDay: number | null = null;
  let foodDepletionDay: number | null = null;
  let co2FailureDay: number | null = null;

  let o2GeneratedTotal = 0;
  let o2WaterFeedTotal = 0;
  let recoveredWaterTotal = 0;

  const maxSimDays = Math.max(missionDays + 365, 3650);
  let o2SupportedDays = 0;
  let waterSupportedDays = 0;
  let foodSupportedDays = 0;
  let co2SupportedDays = 0;

  let endingO2 = o2Tank;
  let endingWater = waterTank;
  let endingFood = foodTank;
  let missionWorstCo2DeficitPerDay = 0;

  // Track cumulative demand coverage across day steps
  let o2StillSupported = true;
  let waterStillSupported = true;
  let foodStillSupported = true;
  let co2StillSupported = true;

  for (let day = 1; day <= maxSimDays; day++) {
    const inMission = day <= missionDays;
    const isOutage = inMission && outageDays > 0 && day >= outageStart && day <= outageEnd;
    const res = inMission ? resupplyByDay.get(day) : undefined;
    if (res) {
      o2Tank += res.o2;
      waterTank += res.water;
      foodTank += res.food;
    }

    // 1. Food consumption (no synthetic food generation invented!)
    if (dailyFoodDemand > 0) {
      if (foodTank + 1e-9 >= dailyFoodDemand) {
        foodTank -= dailyFoodDemand;
        if (foodStillSupported) foodSupportedDays += 1;
      } else {
        const coveredFraction = Math.max(0, foodTank / dailyFoodDemand);
        if (foodStillSupported) {
          foodSupportedDays += coveredFraction;
          foodStillSupported = false;
        }
        if (inMission) {
          foodShortfall += dailyFoodDemand - foodTank;
          if (foodDepletionDay === null) foodDepletionDay = day;
        }
        foodTank = 0;
      }
    } else if (foodStillSupported) {
      foodSupportedDays += 1;
    }

    // 2. Potable water crew draw & recovery (recovery applies strictly to actually used & captured wastewater)
    const crewWaterAvail = waterTank;
    const crewWaterDelivered = Math.min(crewWaterAvail, dailyWaterDemand);
    waterTank -= crewWaterDelivered;
    const crewWaterMiss = Math.max(0, dailyWaterDemand - crewWaterDelivered);

    if (crewWaterMiss > 1e-9) {
      const coveredFraction = dailyWaterDemand > 0 ? crewWaterDelivered / dailyWaterDemand : 1;
      if (waterStillSupported) {
        waterSupportedDays += coveredFraction;
        waterStillSupported = false;
      }
      if (inMission) {
        waterShortfall += crewWaterMiss;
        if (waterDepletionDay === null) waterDepletionDay = day;
      }
    } else if (waterStillSupported) {
      waterSupportedDays += 1;
    }

    const activeWaterProcCap = isOutage ? 0 : effectiveWaterProcCapActive;
    const collectedWastewater = crewWaterDelivered * collectionFrac;
    const recoveredToday = Math.min(
      collectedWastewater * recoveryEff,
      activeWaterProcCap
    );
    waterTank += recoveredToday;
    if (inMission) recoveredWaterTotal += recoveredToday;

    // 3. Oxygen generation via water electrolysis (consumes real water + power; remaining O2 comes from tank)
    const activeO2GenCap = isOutage ? 0 : effectiveO2GenCapActive;
    // Generate only up to daily crew O2 demand (never exceed remaining tank water needed for electrolysis!)
    const targetO2Gen = Math.min(dailyO2Demand, activeO2GenCap);
    const waterForO2 = Math.min(
      Math.max(0, waterTank),
      targetO2Gen * WATER_KG_PER_KG_O2_ELECTROLYSIS
    );
    const o2GeneratedToday = waterForO2 / WATER_KG_PER_KG_O2_ELECTROLYSIS;
    waterTank -= waterForO2;
    if (inMission) {
      o2GeneratedTotal += o2GeneratedToday;
      o2WaterFeedTotal += waterForO2;
    }

    const netO2NeedFromTank = Math.max(0, dailyO2Demand - o2GeneratedToday);
    if (netO2NeedFromTank > 0) {
      if (o2Tank + 1e-9 >= netO2NeedFromTank) {
        o2Tank -= netO2NeedFromTank;
        if (o2StillSupported) o2SupportedDays += 1;
      } else {
        const covered = o2GeneratedToday + o2Tank;
        const coveredFraction = dailyO2Demand > 0 ? Math.min(1, covered / dailyO2Demand) : 1;
        if (o2StillSupported) {
          o2SupportedDays += coveredFraction;
          o2StillSupported = false;
        }
        if (inMission) {
          o2Shortfall += netO2NeedFromTank - o2Tank;
          if (o2DepletionDay === null) o2DepletionDay = day;
        }
        o2Tank = 0;
      }
    } else if (o2StillSupported) {
      o2SupportedDays += 1;
    }

    // 4. CO2 removal processing throughput check
    const activeCo2Cap = isOutage ? 0 : effectiveCo2CapActive;
    const co2DeficitToday = Math.max(0, dailyCo2Demand - activeCo2Cap);
    if (co2DeficitToday > 1e-6) {
      if (inMission) {
        co2ShortfallTotal += co2DeficitToday;
        missionWorstCo2DeficitPerDay = Math.max(missionWorstCo2DeficitPerDay, co2DeficitToday);
        if (co2FailureDay === null) co2FailureDay = day;
      }
      co2StillSupported = false;
    } else if (co2StillSupported) {
      co2SupportedDays += 1;
    }

    if (day === missionDays) {
      endingO2 = o2Tank;
      endingWater = waterTank;
      endingFood = foodTank;
    }

    if (!inMission && !o2StillSupported && !waterStillSupported && !foodStillSupported) {
      break;
    }
  }

  const reserveDays = Math.max(0, cfg.emergencyReserveDays);
  const reserveO2Kg = roundKg(dailyO2Demand * reserveDays);
  const reserveWaterKg = roundKg(dailyWaterDemand * reserveDays);
  const reserveFoodKg = roundKg(dailyFoodDemand * reserveDays);

  const o2ReserveMet = o2Shortfall <= 1e-6 && endingO2 + 1e-6 >= reserveO2Kg;
  const waterReserveMet = waterShortfall <= 1e-6 && endingWater + 1e-6 >= reserveWaterKg;
  const foodReserveMet = foodShortfall <= 1e-6 && endingFood + 1e-6 >= reserveFoodKg;
  const co2RemovalAdequate = co2ShortfallTotal <= 1e-6;

  // Identify limiting subsystem across survival duration and CO2 capacity
  const candidates: Array<{ name: string; days: number }> = [
    { name: 'Oxygen (O2)', days: o2SupportedDays },
    { name: 'Potable Water', days: waterSupportedDays },
    { name: 'Dry Food Solids', days: foodSupportedDays },
  ];
  if (!co2RemovalAdequate || co2SupportedDays < missionDays) {
    candidates.push({ name: 'CO2 Removal Capacity', days: co2SupportedDays });
  }
  candidates.sort((a, b) => a.days - b.days);
  const limiting = candidates[0];
  const modeledSupportedDays = roundDays(limiting.days);

  const warnings: ResourceWarning[] = [];
  if (o2Shortfall > 1e-6) {
    warnings.push({
      id: 'res-o2-shortfall',
      severity: 'CRITICAL',
      subsystem: 'Oxygen (O2)',
      title: `Oxygen depletes on Day ${o2DepletionDay ?? 1}`,
      detail: `Cumulative O2 shortfall of ${roundKg(o2Shortfall)} kg over ${missionDays} days (supports ${roundDays(o2SupportedDays)} days).`,
      sourceRef: 'ntrs-20160005782-table1',
    });
  } else if (!o2ReserveMet) {
    warnings.push({
      id: 'res-o2-reserve',
      severity: 'WARNING',
      subsystem: 'Oxygen (O2)',
      title: 'Oxygen below configured emergency reserve',
      detail: `Ending O2 (${roundKg(endingO2)} kg) is below ${reserveDays}-day reserve target (${reserveO2Kg} kg).`,
    });
  }

  if (waterShortfall > 1e-6) {
    warnings.push({
      id: 'res-water-shortfall',
      severity: 'CRITICAL',
      subsystem: 'Potable Water',
      title: `Potable water depletes on Day ${waterDepletionDay ?? 1}`,
      detail: `Cumulative potable water shortfall of ${roundKg(waterShortfall)} kg over ${missionDays} days (supports ${roundDays(waterSupportedDays)} days).`,
      sourceRef: 'ntrs-20160005782-table1',
    });
  } else if (!waterReserveMet) {
    warnings.push({
      id: 'res-water-reserve',
      severity: 'WARNING',
      subsystem: 'Potable Water',
      title: 'Potable water below configured emergency reserve',
      detail: `Ending potable water (${roundKg(endingWater)} kg) is below ${reserveDays}-day reserve target (${reserveWaterKg} kg).`,
    });
  }

  if (foodShortfall > 1e-6) {
    warnings.push({
      id: 'res-food-shortfall',
      severity: 'CRITICAL',
      subsystem: 'Dry Food Solids',
      title: `Dry food depletes on Day ${foodDepletionDay ?? 1}`,
      detail: `Cumulative dry food shortfall of ${roundKg(foodShortfall)} kg over ${missionDays} days (supports ${roundDays(foodSupportedDays)} days).`,
      sourceRef: 'ntrs-20160005782-table1',
    });
  } else if (!foodReserveMet) {
    warnings.push({
      id: 'res-food-reserve',
      severity: 'WARNING',
      subsystem: 'Dry Food Solids',
      title: 'Dry food below configured emergency reserve',
      detail: `Ending dry food (${roundKg(endingFood)} kg) is below ${reserveDays}-day reserve target (${reserveFoodKg} kg).`,
    });
  }

  if (!co2RemovalAdequate) {
    warnings.push({
      id: 'res-co2-capacity',
      severity: 'CRITICAL',
      subsystem: 'CO2 Removal',
      title: `CO2 removal capacity insufficient (starting Day ${co2FailureDay ?? 1})`,
      detail: `Peak unremoved CO2 of ${roundKg(missionWorstCo2DeficitPerDay)} kg/day exceeds effective scrubbing capacity (${roundKg(effectiveCo2CapActive)} kg/day vs ${dailyCo2Demand} kg/day crew load).`,
      sourceRef: 'nasa-iss-eclss',
    });
  }

  if (powerLimited) {
    warnings.push({
      id: 'res-power-cap',
      severity: 'WARNING',
      subsystem: 'ECLSS Power',
      title: 'ECLSS electrical power budget throttles regeneration',
      detail: `Requested ${totalPowerRequested} kW exceeds ${roundKg(cfg.availableEclssPowerKw)} kW available; CO2, water recovery, and O2 generation are derated in priority order.`,
    });
  }

  const hardwareConfigured =
    cfg.o2GenerationCapacityKgPerDay > 0 ||
    cfg.co2RemovalCapacityKgPerDay > 0 ||
    (cfg.waterProcessingCapacityKgPerDay > 0 && recoveryEff > 0);
  if (zones && hardwareConfigured && !zones.some((z) => z.type === 'eclss')) {
    warnings.push({
      id: 'res-missing-eclss-bay',
      severity: 'WARNING',
      subsystem: 'Physical Integration',
      title: 'Life-support equipment lacks an ECLSS bay in layout',
      detail:
        'Resource parameters configure active ECLSS hardware, but the 2D/3D floorplan has no ECLSS bay allocated for racks/piping.',
      sourceRef: 'nasa-iss-eclss',
    });
  }

  if (
    cfg.o2GenerationCapacityKgPerDay > 0 &&
    o2GeneratedTotal / missionDays + 1e-4 < Math.min(dailyO2Demand, effectiveO2GenCapActive)
  ) {
    warnings.push({
      id: 'res-o2-water-starved',
      severity: 'WARNING',
      subsystem: 'O2 Electrolysis',
      title: 'O2 generation limited by potable feed water availability',
      detail: `Electrolysis generated ${roundKg(o2GeneratedTotal)} kg O2 using ${roundKg(o2WaterFeedTotal)} kg water; depleted potable storage halted electrolysis.`,
      sourceRef: 'heuristic-electrolysis-stoich',
    });
  }

  const hasCriticalShortfall =
    o2Shortfall > 1e-6 ||
    waterShortfall > 1e-6 ||
    foodShortfall > 1e-6 ||
    !co2RemovalAdequate;
  const reservesMet = o2ReserveMet && waterReserveMet && foodReserveMet;
  const status: ResourceAdequacyStatus = hasCriticalShortfall
    ? 'critical_shortfall'
    : !reservesMet || powerLimited
      ? 'deficit'
      : 'adequate';

  const initialCarried = roundKg(cfg.storedOxygenKg + cfg.storedPotableWaterKg + cfg.storedDryFoodKg);
  const resuppliedTotal = roundKg(resuppliedO2Total + resuppliedWaterTotal + resuppliedFoodTotal);
  const carriedConsumablesMassKg = roundKg(initialCarried + resuppliedTotal);

  const avgO2GenPerDay = roundKg(o2GeneratedTotal / missionDays);
  const avgWaterRecPerDay = roundKg(recoveredWaterTotal / missionDays);

  const unmodeledDependencies = [
    'Food packaging, water tanks, and high-pressure O2 vessels (wet/dry tankage mass not included)',
    'CO2 sorbent canisters (e.g., LiOH mass) if open-loop scrubbing is used instead of regenerable CDRA',
    'Initial cabin atmosphere pressurization (N2/O2), airlock depress losses, and hull leakage',
    'Expanded ISS/planetary surface shower, laundry, and dishwashing loads (Table 1 excludes showers unless hygiene rate added)',
    'Radiation water-wall shielding bags (kept separate from potable inventory to prevent double-counting)',
  ];

  const assumptions: MissionResourceReport['assumptions'] = [
    {
      parameter: 'Crew metabolic O2 / Food / Drinking+Food Water / CO2',
      value: `${o2Rate} / ${foodRate} / ${drinkWaterRate} / ${co2Rate} kg/CM-d (Hygiene/flush: ${hygieneWaterRate} kg/CM-d)`,
      basis:
        o2Rate === NTRS_20160005782_TABLE1_RATES.o2KgPerCmDay &&
        foodRate === NTRS_20160005782_TABLE1_RATES.dryFoodKgPerCmDay &&
        drinkWaterRate === NTRS_20160005782_TABLE1_RATES.drinkingFoodWaterKgPerCmDay &&
        co2Rate === NTRS_20160005782_TABLE1_RATES.co2KgPerCmDay
          ? 'published_study_baseline'
          : 'user_configured',
      referenceId: 'ntrs-20160005782-table1',
    },
    {
      parameter: 'Water recovery loop',
      value: `${Math.round(collectionFrac * 100)}% collected wastewater × ${Math.round(recoveryEff * 100)}% recovery (cap ${cfg.waterProcessingCapacityKgPerDay} kg/d)`,
      basis: 'user_configured',
      referenceId: 'nasa-iss-wrs-98',
    },
    {
      parameter: 'O2 electrolysis feed water & power',
      value: `${WATER_KG_PER_KG_O2_ELECTROLYSIS.toFixed(3)} kg H2O/kg O2 · ${o2PowerPerKg} kW per kg O2/d`,
      basis: 'studio_heuristic',
      referenceId: 'heuristic-electrolysis-stoich',
    },
  ];

  const references = [
    ENGINEERING_REFERENCES_BY_ID['ntrs-20160005782-table1'],
    ENGINEERING_REFERENCES_BY_ID['nasa-iss-eclss'],
    ENGINEERING_REFERENCES_BY_ID['nasa-iss-wrs-98'],
    ENGINEERING_REFERENCES_BY_ID['heuristic-electrolysis-stoich'],
  ].filter(Boolean);

  return {
    status,
    assessed: true,
    configured: true,
    missionDays,
    crewSize,
    modeledSupportedDays,
    limitingSubsystem: limiting.name,
    reservesMet,
    co2RemovalAdequate,
    o2WaterFeedTotalKg: roundKg(o2WaterFeedTotal),
    recoveredWaterTotalKg: roundKg(recoveredWaterTotal),
    powerDemandKw: totalPowerRequested,
    availableEclssPowerKw: roundKg(cfg.availableEclssPowerKw),
    powerLimited,
    initialCarriedConsumablesMassKg: initialCarried,
    resuppliedConsumablesMassKg: resuppliedTotal,
    carriedConsumablesMassKg,
    consumablesMassBasis: 'explicit_resource_model',
    subsystems: {
      oxygen: {
        subsystem: 'oxygen',
        label: 'Oxygen (O2)',
        dailyGrossDemandKg: dailyO2Demand,
        dailyRecoveredOrGeneratedKg: avgO2GenPerDay,
        dailyNetDrawKg: roundKg(Math.max(0, dailyO2Demand - avgO2GenPerDay)),
        missionTotalDemandKg: roundKg(dailyO2Demand * missionDays),
        initialStoredKg: roundKg(cfg.storedOxygenKg),
        resuppliedKg: roundKg(resuppliedO2Total),
        endingInventoryKg: roundKg(endingO2),
        reserveRequiredKg: reserveO2Kg,
        reserveMet: o2ReserveMet,
        shortfallKg: roundKg(o2Shortfall),
        depletionDay: o2DepletionDay,
        supportedDays: roundDays(o2SupportedDays),
        capacityKgPerDay: roundKg(cfg.o2GenerationCapacityKgPerDay),
        effectiveCapacityKgPerDay: roundKg(effectiveO2GenCapActive),
        capacityDeficitKgPerDay: roundKg(Math.max(0, dailyO2Demand - effectiveO2GenCapActive)),
      },
      potableWater: {
        subsystem: 'potable_water',
        label: 'Potable Water',
        dailyGrossDemandKg: roundKg(dailyWaterDemand + o2WaterFeedTotal / missionDays),
        dailyRecoveredOrGeneratedKg: avgWaterRecPerDay,
        dailyNetDrawKg: roundKg(Math.max(0, dailyWaterDemand + o2WaterFeedTotal / missionDays - avgWaterRecPerDay)),
        missionTotalDemandKg: roundKg(dailyWaterDemand * missionDays),
        initialStoredKg: roundKg(cfg.storedPotableWaterKg),
        resuppliedKg: roundKg(resuppliedWaterTotal),
        endingInventoryKg: roundKg(endingWater),
        reserveRequiredKg: reserveWaterKg,
        reserveMet: waterReserveMet,
        shortfallKg: roundKg(waterShortfall),
        depletionDay: waterDepletionDay,
        supportedDays: roundDays(waterSupportedDays),
        capacityKgPerDay: roundKg(cfg.waterProcessingCapacityKgPerDay),
        effectiveCapacityKgPerDay: roundKg(effectiveWaterProcCapActive),
        capacityDeficitKgPerDay: roundKg(Math.max(0, dailyWaterDemand * collectionFrac - effectiveWaterProcCapActive)),
      },
      dryFood: {
        subsystem: 'dry_food',
        label: 'Dry Food Solids',
        dailyGrossDemandKg: dailyFoodDemand,
        dailyRecoveredOrGeneratedKg: 0,
        dailyNetDrawKg: dailyFoodDemand,
        missionTotalDemandKg: roundKg(dailyFoodDemand * missionDays),
        initialStoredKg: roundKg(cfg.storedDryFoodKg),
        resuppliedKg: roundKg(resuppliedFoodTotal),
        endingInventoryKg: roundKg(endingFood),
        reserveRequiredKg: reserveFoodKg,
        reserveMet: foodReserveMet,
        shortfallKg: roundKg(foodShortfall),
        depletionDay: foodDepletionDay,
        supportedDays: roundDays(foodSupportedDays),
        capacityKgPerDay: 0,
        effectiveCapacityKgPerDay: 0,
        capacityDeficitKgPerDay: 0,
      },
      co2Removal: {
        subsystem: 'co2_removal',
        label: 'CO2 Removal',
        dailyGrossDemandKg: dailyCo2Demand,
        dailyRecoveredOrGeneratedKg: 0,
        dailyNetDrawKg: dailyCo2Demand,
        missionTotalDemandKg: roundKg(dailyCo2Demand * missionDays),
        initialStoredKg: 0,
        resuppliedKg: 0,
        endingInventoryKg: 0,
        reserveRequiredKg: 0,
        reserveMet: co2RemovalAdequate,
        shortfallKg: roundKg(co2ShortfallTotal),
        depletionDay: co2FailureDay,
        supportedDays: roundDays(co2SupportedDays),
        capacityKgPerDay: roundKg(cfg.co2RemovalCapacityKgPerDay),
        effectiveCapacityKgPerDay: roundKg(effectiveCo2CapActive),
        capacityDeficitKgPerDay: roundKg(Math.max(0, dailyCo2Demand - effectiveCo2CapActive)),
      },
    },
    warnings,
    unmodeledDependencies,
    assumptions,
    references,
  };
}
