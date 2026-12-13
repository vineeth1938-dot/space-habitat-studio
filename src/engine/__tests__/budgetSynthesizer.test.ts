import { beforeEach, describe, expect, it } from 'vitest';
import { HABITAT_PRESETS } from '../../data/presets';
import { getCompatibleHullMaterials, HULL_MATERIALS } from '../../data/materialCatalog';
import { verifyAiHardConstraints } from '../aiActionValidator';
import { synthesizeHabitatForBudget } from '../budgetSynthesizer';
import { computeHullMetrics, sanitizeMissionConfig } from '../hullMath';
import { estimateBunkCapacity, evaluateHabitat } from '../ruleEngine';
import { evaluateStormShelterStress, getStormPreset } from '../../services/noaaSpaceWeather';
import { useHabitatStore } from '../../store/habitatStore';

describe('Budget & Materials Full-Habitat Synthesizer', () => {
  beforeEach(() => {
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
  });

  it.each([2, 4])('seats %i modeled bunks within the demo budget before Auto-Optimize', (crewSize) => {
    const { recommended } = synthesizeHabitatForBudget({
      targetBudgetM: 350,
      crewSize,
      durationDays: 180,
      gravity: '0g',
      launchProvider: 'super_heavy_reusable',
      priority: 'balanced',
      reserveDays: 5,
    });
    const sleepBays = (zones: typeof recommended.zones) => zones.filter((zone) => zone.type === 'crew_quarters');
    expect(sleepBays(recommended.zones)).toHaveLength(crewSize / 2);
    expect(sleepBays(recommended.zones).map(estimateBunkCapacity)).toEqual(Array(crewSize / 2).fill(2));
    expect(useHabitatStore.getState().applyBudgetDesign(recommended.mission, recommended.zones).ok).toBe(true);
    useHabitatStore.getState().runJudgeTourStep(1);
    const { zones, report } = useHabitatStore.getState();
    expect(sleepBays(zones)).toHaveLength(crewSize / 2);
    expect(report.costBreakdown.withinBudget).toBe(true);
    expect(report.violations.some((violation) => violation.category === 'ACOUSTIC' && violation.severity !== 'PASS')).toBe(false);
  });

  it('synthesizes a complete feasible habitat within budget with materials, resources, valid geometry, and zero overlaps', () => {
    const result = synthesizeHabitatForBudget({
      targetBudgetM: 450,
      crewSize: 4,
      durationDays: 90,
      gravity: '1/6g',
      launchProvider: 'super_heavy_reusable',
      priority: 'balanced',
      reserveDays: 5,
    });

    expect(result.feasibleWithinBudget).toBe(true);
    expect(result.recommended.withinBudget).toBe(true);
    expect(result.recommended.costBreakdown.totalProgramCostM).toBeLessThanOrEqual(450);
    expect(result.recommended.report.geometryValid).toBe(true);
    expect(result.recommended.report.resources.status).toBe('adequate');
    expect(result.recommended.report.resources.modeledSupportedDays).toBeGreaterThanOrEqual(90);
    expect(result.recommended.mission.materials).toBeDefined();
    expect(result.recommended.zones.length).toBeGreaterThanOrEqual(7);
    expect(
      result.recommended.report.violations.some((v) => v.id === 'geom-overlap' || v.id === 'geom-oob')
    ).toBe(false);
    expect(result.alternatives.length).toBeGreaterThanOrEqual(1);
    for (const alternative of result.alternatives) {
      expect(alternative.costBreakdown.totalProgramCostM).toBeLessThanOrEqual(450);
      expect(alternative.report.resources.status).toBe('adequate');
    }
  });

  it('reports honest infeasibility for impossibly low budgets without dropping required crew or life-support', () => {
    const result = synthesizeHabitatForBudget({
      targetBudgetM: 5, // $5M is far below any physical 6-crew 365-day Mars habitat
      crewSize: 6,
      durationDays: 365,
      gravity: '3/8g',
      launchProvider: 'heritage_expendable',
      priority: 'min_cost',
      reserveDays: 10,
    });

    expect(result.feasibleWithinBudget).toBe(false);
    expect(result.recommended.withinBudget).toBe(false);
    expect(result.minimumFeasibleBudgetM).toBeGreaterThan(5);
    expect(result.recommended.mission.crewSize).toBe(6);
    expect(result.recommended.mission.durationDays).toBe(365);
    expect(result.recommended.report.resources.status).toBe('adequate');
    expect(result.tradeoffNotes.some((n) => n.toLowerCase().includes('below'))).toBe(true);
  });

  it('rejects a cap one dollar below the minimum and gives optional reserves only to affordable designs', () => {
    const request = {
      crewSize: 4,
      durationDays: 90,
      gravity: '1/6g',
      launchProvider: 'super_heavy_reusable',
      reserveDays: 10,
    } as const;
    const floor = synthesizeHabitatForBudget({ ...request, targetBudgetM: 0 });
    expect(floor.minimumFeasibleBudgetM).not.toBeNull();
    const minimum = floor.minimumFeasibleBudgetM!;
    const below = synthesizeHabitatForBudget({
      ...request, targetBudgetM: Number((minimum - 0.000001).toFixed(6)),
    });
    expect(below.feasibleWithinBudget).toBe(false);

    const fit = synthesizeHabitatForBudget({ ...request, targetBudgetM: minimum });
    expect(fit.feasibleWithinBudget).toBe(true);
    expect(fit.recommended.costBreakdown.totalProgramCostM).toBeLessThanOrEqual(minimum);
    expect(fit.recommended.mission.resources?.emergencyReserveDays).toBe(0);
    expect(fit.recommended.report.resources.modeledSupportedDays).toBeGreaterThanOrEqual(90);
  });

  it('distinguishes surface ISRU regolith launch savings, acoustic aerogel damping, and borated PE storm shielding without double counting', () => {
    const base = HABITAT_PRESETS.find((p) => p.id === 'artemis-lunar-dome')!;
    expect(getCompatibleHullMaterials('0g').some((m) => m.id === 'sintered_regolith')).toBe(false);
    expect(getCompatibleHullMaterials('1/6g').some((m) => m.id === 'sintered_regolith')).toBe(true);

    const earthLaunched = {
      ...base.mission,
      materials: {
        hullMaterial: 'al_li_2195' as const,
        interiorMaterial: 'al_isogrid' as const,
        shieldingMaterial: 'hdpe_polyethylene' as const,
        launchProvider: 'heritage_expendable' as const,
      },
    };
    const isruShielded = {
      ...base.mission,
      materials: {
        hullMaterial: 'sintered_regolith' as const,
        interiorMaterial: 'acoustic_aerogel' as const,
        shieldingMaterial: 'regolith_berm' as const,
        launchProvider: 'heritage_expendable' as const,
      },
    };

    const mEarth = computeHullMetrics(earthLaunched, base.zones);
    const mIsru = computeHullMetrics(isruShielded, base.zones);
    expect(HULL_MATERIALS.sintered_regolith.launchMassFraction).toBeLessThan(1.0);
    expect(mIsru.costBreakdown.totalLaunchedMassKg).toBeLessThan(
      mEarth.costBreakdown.totalLaunchedMassKg
    );
    expect(mIsru.costBreakdown.launchCostM).toBeLessThan(mEarth.costBreakdown.launchCostM);

    const rEarth = evaluateHabitat(earthLaunched, base.zones);
    const rIsru = evaluateHabitat(isruShielded, base.zones);
    const x10 = getStormPreset('extreme_x10');
    const sEarth = evaluateStormShelterStress(earthLaunched, base.zones, rEarth, x10);
    const sIsru = evaluateStormShelterStress(isruShielded, base.zones, rIsru, x10);
    expect(sIsru.shieldingArealDensityGcm2).toBeGreaterThan(sEarth.shieldingArealDensityGcm2);
    expect(sIsru.shieldedDoseMsv).toBeLessThan(sEarth.shieldedDoseMsv);

    // Verify no acoustic pair worsens when acoustic_aerogel is active
    const maxEarthDba = Math.max(0, ...rEarth.acousticPairs.map((p) => p.receivedDba));
    const maxIsruDba = Math.max(0, ...rIsru.acousticPairs.map((p) => p.receivedDba));
    expect(maxIsruDba).toBeLessThanOrEqual(maxEarthDba);
  });

  it('applies a synthesized full-budget design cleanly in the store with full undo support', () => {
    const prevZones = JSON.stringify(useHabitatStore.getState().zones);
    const prevName = useHabitatStore.getState().mission.name;

    const synth = synthesizeHabitatForBudget({
      targetBudgetM: 350,
      crewSize: 4,
      durationDays: 60,
      gravity: '3/8g',
      launchProvider: 'super_heavy_reusable',
      footprintPreference: 'l_shape',
    });

    const store = useHabitatStore.getState();
    store.setBudgetModalOpen(true);
    const before = useHabitatStore.getState();
    const rejected = before.applyBudgetDesign({
      ...synth.recommended.mission,
      materials: { ...synth.recommended.mission.materials!, targetBudgetM: 1 },
    }, synth.recommended.zones);
    expect(rejected).toMatchObject({ ok: false, error: expect.stringContaining('budget cap') });
    expect(useHabitatStore.getState()).toBe(before);

    expect(before.applyBudgetDesign(
      synth.recommended.mission, synth.recommended.zones, 'Budget Mars L-Shape'
    )).toEqual({ ok: true });
    const st = useHabitatStore.getState();
    expect(st.mission.materials).toBeDefined();
    expect(st.mission.resources?.configured).toBe(true);
    expect(st.mission.hull.footprintPreset).toBe('l_shape');
    expect(st.report.costBreakdown).toMatchObject({
      configured: true,
      targetBudgetM: 350,
      withinBudget: true,
      totalProgramCostM: synth.recommended.costBreakdown.totalProgramCostM,
    });
    expect(st.budgetModalOpen).toBe(false);

    useHabitatStore.getState().undo();
    expect(useHabitatStore.getState().mission.name).toBe(prevName);
    expect(JSON.stringify(useHabitatStore.getState().zones)).toBe(prevZones);
  });

  it('sanitizes surface-only materials out of 0g orbital configs and blocks silent AI material mutations', () => {
    const base = HABITAT_PRESETS.find((p) => p.id === 'iss-destiny-node')!;
    const sanitized = sanitizeMissionConfig({
      ...base.mission,
      gravity: '0g',
      materials: {
        hullMaterial: 'sintered_regolith',
        interiorMaterial: 'acoustic_aerogel',
        shieldingMaterial: 'regolith_berm',
        launchProvider: 'super_heavy_reusable',
      },
    });
    expect(sanitized.materials?.hullMaterial).toBe('al_li_2195');
    expect(sanitized.materials?.shieldingMaterial).toBe('hdpe_polyethylene');
    expect(sanitized.materials?.interiorMaterial).toBe('acoustic_aerogel');

    const beforeMission = sanitizeMissionConfig({
      ...base.mission,
      materials: {
        hullMaterial: 'kevlar_vectran',
        interiorMaterial: 'al_isogrid',
        shieldingMaterial: 'hdpe_polyethylene',
        launchProvider: 'commercial_heavy',
      },
    });
    const afterMission = sanitizeMissionConfig({
      ...base.mission,
      materials: {
        hullMaterial: 'al_li_2195',
        interiorMaterial: 'al_isogrid',
        shieldingMaterial: 'hdpe_polyethylene',
        launchProvider: 'commercial_heavy',
      },
    });
    const beforeReport = evaluateHabitat(beforeMission, base.zones);
    const afterReport = evaluateHabitat(afterMission, base.zones);
    const check = verifyAiHardConstraints(
      beforeMission,
      base.zones,
      afterMission,
      base.zones,
      beforeReport,
      afterReport
    );
    expect(check.passed).toBe(false);
    expect(check.failureReasons.some((r) => r.toLowerCase().includes('materials'))).toBe(true);
  });
});
