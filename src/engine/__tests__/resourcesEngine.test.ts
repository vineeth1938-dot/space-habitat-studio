import { describe, expect, it } from 'vitest';
import {
  createOpenLoopBaselineResources,
  createRegenerativeStudyResources,
  evaluateMissionResources,
  NTRS_20160005782_TABLE1_RATES,
  WATER_KG_PER_KG_O2_ELECTROLYSIS,
} from '../resourcesEngine';
import { computeHullMetrics } from '../hullMath';
import { evaluateHabitat } from '../ruleEngine';
import { MissionConfig } from '../../types/habitat';

function baseMission(crewSize = 6, durationDays = 30): MissionConfig {
  return {
    name: 'Resource Endurance Test',
    crewSize,
    durationDays,
    gravity: '3/8g',
    hull: {
      type: 'rigid_cylinder',
      diameter: 7.0,
      length: 14.0,
      decks: 1,
      wallThickness: 0.25,
      footprintPreset: 'rectangle',
    },
  };
}

describe('Feature 2 Acceptance — Mission Resources, Stoichiometry & Mass Accounting', () => {
  it('computes exact NTRS 20160005782 Table 1 baseline quantities for 6 crew × 30 days open-loop without reserves', () => {
    const mission = baseMission(6, 30);
    mission.resources = createOpenLoopBaselineResources(6, 30, {
      includeMinimalHygieneFlush: false,
      reserveDays: 0,
    });
    const res = evaluateMissionResources(mission, []);

    expect(res.assessed).toBe(true);
    expect(res.status).toBe('adequate');
    expect(res.subsystems.oxygen.missionTotalDemandKg).toBeCloseTo(151.2, 2);
    expect(res.subsystems.dryFood.missionTotalDemandKg).toBeCloseTo(111.6, 2);
    expect(res.subsystems.potableWater.missionTotalDemandKg).toBeCloseTo(633.6, 2);
    expect(res.subsystems.co2Removal.missionTotalDemandKg).toBeCloseTo(180.0, 2);
    expect(res.modeledSupportedDays).toBe(30);
    expect(res.consumablesMassBasis).toBe('explicit_resource_model');
  });

  it('responds accurately to crew count, duration, and emergency reserve day requirements', () => {
    const mission = baseMission(4, 20);
    mission.resources = createOpenLoopBaselineResources(4, 20, { reserveDays: 5 });
    const adequateRes = evaluateMissionResources(mission, []);
    expect(adequateRes.status).toBe('adequate');
    expect(adequateRes.reservesMet).toBe(true);
    expect(adequateRes.subsystems.oxygen.missionTotalDemandKg).toBeCloseTo(
      4 * 20 * NTRS_20160005782_TABLE1_RATES.o2KgPerCmDay,
      2
    );

    // Strip inventories back to 20 days while demanding 5 reserve days -> deficit
    mission.resources = {
      ...createOpenLoopBaselineResources(4, 20, { reserveDays: 0 }),
      emergencyReserveDays: 5,
    };
    const deficitRes = evaluateMissionResources(mission, []);
    expect(deficitRes.reservesMet).toBe(false);
    expect(deficitRes.status).toBe('deficit');
  });

  it('handles zero inventory, missing ECLSS capacity, inadequate CO2 scrubbing, recovery loss, and outages with finite numbers', () => {
    const mission = baseMission(6, 30);
    mission.resources = {
      ...createOpenLoopBaselineResources(6, 30),
      storedOxygenKg: 0,
      storedPotableWaterKg: 0,
      storedDryFoodKg: 0,
      co2RemovalCapacityKgPerDay: 2.0, // daily CO2 gen is 6.0 kg/d -> 4 kg/d deficit!
      wastewaterCollectionFraction: 0.9,
      waterRecoveryEfficiency: 0.8,
      waterProcessingCapacityKgPerDay: 10,
      plannedOutageDays: 5,
    };
    const res = evaluateMissionResources(mission, []);

    expect(res.status).toBe('critical_shortfall');
    expect(res.co2RemovalAdequate).toBe(false);
    expect(res.subsystems.co2Removal.capacityDeficitKgPerDay).toBeCloseTo(4.0, 2);
    expect(res.modeledSupportedDays).toBe(0);
    expect(Number.isFinite(res.carriedConsumablesMassKg)).toBe(true);
    expect(Number.isFinite(res.subsystems.potableWater.endingInventoryKg)).toBe(true);
    expect(res.warnings.length).toBeGreaterThan(0);

    // An ECLSS room alone must NOT invent CO2 capacity when equipment capacity is 0
    mission.resources = {
      ...createOpenLoopBaselineResources(6, 30),
      co2RemovalCapacityKgPerDay: 0,
    };
    const noCo2Equip = evaluateMissionResources(mission, [
      {
        id: 'eclss-1',
        type: 'eclss',
        label: 'ECLSS',
        deck: 0,
        x: 1,
        y: 1,
        width: 2.5,
        height: 2.5,
        rotation: 0,
        zHeight: 2.4,
      },
    ]);
    expect(noCo2Equip.co2RemovalAdequate).toBe(false);
    expect(noCo2Equip.status).toBe('critical_shortfall');
  });

  it('couples O2 generation strictly to water stoichiometry and available power without inventing free O2/water', () => {
    const mission = baseMission(6, 30);
    // Enough power (10 kW) but ZERO potable water for electrolysis -> O2 generation cannot conjure O2 out of thin air
    mission.resources = {
      ...createRegenerativeStudyResources(6, 30),
      storedOxygenKg: 10,
      storedPotableWaterKg: 0,
      drinkingFoodWaterKgPerCmDay: 0,
      hygieneFlushWaterKgPerCmDay: 0,
      wastewaterCollectionFraction: 0,
      waterRecoveryEfficiency: 0,
      o2GenerationCapacityKgPerDay: 5.04,
      o2GenerationAvailability: 1,
      availableEclssPowerKw: 10,
    };
    const dryElectrolyzer = evaluateMissionResources(mission, []);
    expect(dryElectrolyzer.o2WaterFeedTotalKg).toBe(0);
    expect(dryElectrolyzer.subsystems.oxygen.shortfallKg).toBeGreaterThan(0);

    // Plenty of water (500 kg) and O2 capacity, but 0 available power -> O2 generator cannot run!
    mission.resources = {
      ...createOpenLoopBaselineResources(6, 30),
      storedOxygenKg: 20,
      storedPotableWaterKg: 500,
      o2GenerationCapacityKgPerDay: 5.04,
      o2GenerationAvailability: 1,
      o2GenerationPowerKwPerKgDay: 0.35,
      availableEclssPowerKw: 0.45, // only enough for CO2 scrubber (0.45 kW)
      co2RemovalPowerKw: 0.45,
    };
    const powerStarved = evaluateMissionResources(mission, []);
    expect(powerStarved.powerLimited).toBe(true);
    expect(powerStarved.o2WaterFeedTotalKg).toBe(0);
    expect(powerStarved.subsystems.oxygen.shortfallKg).toBeGreaterThan(0);

    // Powered electrolyzer draws ~1.126 kg H2O per kg O2 produced
    mission.resources = {
      ...mission.resources,
      availableEclssPowerKw: 10.0,
    };
    const powered = evaluateMissionResources(mission, []);
    expect(powered.o2WaterFeedTotalKg).toBeGreaterThan(0);
    expect(powered.o2WaterFeedTotalKg).toBeCloseTo(
      powered.subsystems.oxygen.dailyRecoveredOrGeneratedKg * 30 * WATER_KG_PER_KG_O2_ELECTROLYSIS,
      0
    );
  });

  it('accounts scheduled resupply accurately without double-counting consumables mass', () => {
    const mission = baseMission(6, 30);
    mission.resources = {
      ...createOpenLoopBaselineResources(6, 15, { reserveDays: 0 }),
      co2RemovalCapacityKgPerDay: 6.0,
      resupplyEvents: [
        {
          id: 'resup-1',
          day: 15,
          label: 'Dragon Cargo',
          oxygenKg: 6 * 15 * NTRS_20160005782_TABLE1_RATES.o2KgPerCmDay,
          potableWaterKg: 6 * 15 * NTRS_20160005782_TABLE1_RATES.drinkingFoodWaterKgPerCmDay,
          dryFoodKg: 6 * 15 * NTRS_20160005782_TABLE1_RATES.dryFoodKgPerCmDay,
        },
      ],
    };
    const res = evaluateMissionResources(mission, []);
    expect(res.status).toBe('adequate');
    expect(res.resuppliedConsumablesMassKg).toBeCloseTo(res.initialCarriedConsumablesMassKg, 1);

    // Verify no double counting in computeHullMetrics & evaluateHabitat
    const lumpedMission = baseMission(6, 30);
    const lumpedMetrics = computeHullMetrics(lumpedMission, []);
    expect(lumpedMetrics.consumablesMassBasis).toBe('legacy_lumped_estimate');

    const explicitMetrics = computeHullMetrics(mission, []);
    expect(explicitMetrics.consumablesMassBasis).toBe('explicit_resource_model');
    // Carried mass replaces lumped crew*days*4.2 instead of adding on top of it!
    const delta = lumpedMetrics.estimatedMassKg - explicitMetrics.estimatedMassKg;
    expect(Math.abs(delta)).toBeGreaterThan(50);
  });

  it('keeps legacy snapshots without resources config as explicitly not_assessed', () => {
    const legacyMission = baseMission(6, 30);
    delete legacyMission.resources;
    const report = evaluateHabitat(legacyMission, []);
    expect(report.resources.status).toBe('not_assessed');
    expect(report.resources.assessed).toBe(false);
    expect(report.consumablesMassBasis).toBe('legacy_lumped_estimate');
  });
});
