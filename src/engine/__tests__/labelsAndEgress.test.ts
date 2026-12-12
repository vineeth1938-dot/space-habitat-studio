import { beforeEach, describe, expect, it } from 'vitest';
import { ENGINEERING_REFERENCES } from '../../data/engineeringReferences';
import { HABITAT_PRESETS } from '../../data/presets';
import { evaluateEgressAStar } from '../egressAStar';
import {
  egressEndpointFromReport,
  formatEgressEndpoint,
  formatEgressTransition,
  resolveEgressState,
} from '../egressSummary';
import { groupLayoutChecks } from '../layoutCheckGroups';
import { evaluateHabitat } from '../ruleEngine';
import { useHabitatStore } from '../../store/habitatStore';
import { buildAuditJsonPayload, buildPrintableAuditHtml } from '../../utils/exportReport';

describe('Egress reachability formatting, modeled layout score labels, and workflow safeguards', () => {
  beforeEach(() => {
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
  });

  it('formats all egress transitions using actual reachability state rather than distance === 0', () => {
    // 1. Blocked -> Reachable (nominal 9.6m route)
    const blockedToReachable = formatEgressTransition(
      { assessed: true, reachable: false, distanceM: 0 },
      { assessed: true, reachable: true, distanceM: 9.6 }
    );
    expect(blockedToReachable.label).toBe('Egress: Blocked → Reachable, 9.6 m');
    expect(blockedToReachable.tone).toBe('success');

    // 2. Legitimate zero-distance reachable route remains valid (never "Blocked")
    const zeroReachable = formatEgressTransition(
      { assessed: true, reachable: true, distanceM: 0 },
      { assessed: true, reachable: true, distanceM: 0 }
    );
    expect(zeroReachable.beforeState).toBe('reachable');
    expect(zeroReachable.afterState).toBe('reachable');
    expect(zeroReachable.label).toBe('Egress: Reachable, 0.0 m → 0.0 m');
    expect(zeroReachable.tone).toBe('success');

    const blockedToZeroReachable = formatEgressTransition(
      { assessed: true, reachable: false, distanceM: 0 },
      { assessed: true, reachable: true, distanceM: 0 }
    );
    expect(blockedToZeroReachable.label).toBe('Egress: Blocked → Reachable, 0.0 m');
    expect(blockedToZeroReachable.tone).toBe('success');

    // 3. Reachable -> Reachable (faster vs slower)
    const faster = formatEgressTransition(
      { assessed: true, reachable: true, distanceM: 12.4 },
      { assessed: true, reachable: true, distanceM: 9.6 }
    );
    expect(faster.label).toBe('Egress: Reachable, 12.4 m → 9.6 m');
    expect(faster.tone).toBe('success');

    const slower = formatEgressTransition(
      { assessed: true, reachable: true, distanceM: 8.2 },
      { assessed: true, reachable: true, distanceM: 10.5 }
    );
    expect(slower.label).toBe('Egress: Reachable, 8.2 m → 10.5 m');
    expect(slower.tone).toBe('neutral');

    // 4. Reachable -> Blocked (never success color)
    const reachableToBlocked = formatEgressTransition(
      { assessed: true, reachable: true, distanceM: 9.6 },
      { assessed: true, reachable: false, distanceM: 0 }
    );
    expect(reachableToBlocked.label).toBe('Egress: Reachable, 9.6 m → Blocked');
    expect(reachableToBlocked.afterState).toBe('blocked');
    expect(reachableToBlocked.tone).toBe('danger');
    expect(reachableToBlocked.tone).not.toBe('success');

    // 5. Blocked -> Blocked (including partial route where worstCaseDistanceM > 0)
    const partialBlockedReport = egressEndpointFromReport({
      airlockPaths: [
        {
          fromZoneId: 'z1',
          fromLabel: 'Crew Quarters',
          targetZoneId: 'a1',
          targetLabel: 'Airlock',
          targetType: 'airlock',
          deck: 0,
          reachable: false,
          distanceM: 0,
          transitTimeSec: 0,
          points: [],
          minClearanceM: 0,
        },
      ],
      shelterPaths: [],
      overallReachable: false,
      shelterReachable: false,
      worstCaseDistanceM: 7.5,
      worstCaseTimeSec: 8.8,
      worstShelterDistanceM: 0,
      worstShelterTimeSec: 0,
      bottleneckPoints: [],
      gridResolutionM: 0.25,
    });
    expect(resolveEgressState(partialBlockedReport)).toBe('blocked');
    const blockedToBlocked = formatEgressTransition(partialBlockedReport, partialBlockedReport);
    expect(blockedToBlocked.label).toBe('Egress: Blocked → Blocked');
    expect(blockedToBlocked.tone).toBe('danger');
    expect(blockedToBlocked.tone).not.toBe('success');

    // 6. Missing / unassessed route data
    expect(formatEgressTransition(null, undefined)).toMatchObject({
      beforeState: 'unassessed',
      afterState: 'unassessed',
      label: 'Egress: Not assessed',
      tone: 'neutral',
    });
    expect(
      formatEgressTransition(null, { assessed: true, reachable: true, distanceM: 9.6 })
    ).toMatchObject({
      label: 'Egress: Not assessed → Reachable, 9.6 m',
      tone: 'neutral',
    });
    expect(
      formatEgressTransition(null, { assessed: true, reachable: false, distanceM: 0 })
    ).toMatchObject({
      label: 'Egress: Not assessed → Blocked',
      tone: 'danger',
    });
    expect(
      formatEgressTransition({ assessed: true, reachable: false, distanceM: 0 }, null)
    ).toMatchObject({
      label: 'Egress: Blocked → Not assessed',
      tone: 'warning',
    });
    expect(formatEgressEndpoint(undefined)).toBe('Not assessed');

    const emptyEgress = evaluateEgressAStar(HABITAT_PRESETS[0].mission.hull, []);
    const emptyEp = egressEndpointFromReport(emptyEgress);
    expect(resolveEgressState(emptyEp)).toBe('unassessed');
    expect(groupLayoutChecks(evaluateHabitat(HABITAT_PRESETS[0].mission, [])).primary[3].metric).toBe(
      'Not assessed'
    );
  });

  it('populates explicit reachability metadata in Auto-Optimize and restores baseline cleanly on Undo', () => {
    const initial = useHabitatStore.getState();
    const initialScore = initial.report.score;
    expect(initial.report.egress.overallReachable).toBe(false);

    initial.runAutoOptimize();
    const optimized = useHabitatStore.getState();
    const summary = optimized.lastOptimization;
    expect(summary).not.toBeNull();
    expect(summary!.beforeEgressReachable).toBe(false);
    expect(summary!.afterEgressReachable).toBe(true);
    expect(summary!.beforeEgressAssessed).toBe(true);
    expect(summary!.afterEgressAssessed).toBe(true);
    expect(summary!.iterations).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(summary!.elapsedMs)).toBe(true);

    const formatted = formatEgressTransition(
      {
        assessed: summary!.beforeEgressAssessed,
        reachable: summary!.beforeEgressReachable,
        distanceM: summary!.beforeWorstEgressM,
      },
      {
        assessed: summary!.afterEgressAssessed,
        reachable: summary!.afterEgressReachable,
        distanceM: summary!.afterWorstEgressM,
      }
    );
    expect(formatted.label).toBe(
      `Egress: Blocked → Reachable, ${summary!.afterWorstEgressM.toFixed(1)} m`
    );
    expect(formatted.tone).toBe('success');

    optimized.revertOptimization();
    const reverted = useHabitatStore.getState();
    expect(reverted.lastOptimization).toBeNull();
    expect(reverted.report.score).toBe(initialScore);
    expect(reverted.report.egress.overallReachable).toBe(false);
  });

  it('preserves hull, materials, budget cap, and valid multi-deck assignments across Auto-Optimize', () => {
    const store = useHabitatStore.getState();
    store.loadPreset('transhab-mars-inflatable');
    store.updateHull({ decks: 3, diameter: 8, length: 12, footprintPreset: 'rounded_rectangle' });
    store.updateMaterials({ targetBudgetM: 900 });
    store.setActiveDeck(2);
    store.addZone('work');

    const before = useHabitatStore.getState();
    const beforeZoneCount = before.zones.length;
    const beforeCost = before.report.costBreakdown.totalProgramCostM;
    const beforeHull = structuredClone(before.mission.hull);
    const beforeMaterials = structuredClone(before.mission.materials);

    before.runAutoOptimize();
    const after = useHabitatStore.getState();

    expect(after.mission.hull).toEqual(beforeHull);
    expect(after.mission.materials).toEqual(beforeMaterials);
    expect(after.report.costBreakdown.totalProgramCostM).toBe(beforeCost);
    expect(after.zones).toHaveLength(beforeZoneCount);
    expect(after.zones.every((z) => z.deck >= 0 && z.deck < after.mission.hull.decks)).toBe(true);
    expect(after.zones.some((z) => z.deck === 2)).toBe(true);
  });

  it('uses Modeled layout score consistently across exported reports and reference documentation', () => {
    const state = useHabitatStore.getState();
    const audit = buildAuditJsonPayload(
      state.mission,
      state.zones,
      state.report,
      state.weather,
      state.stormStress,
      state.snapshots
    );
    const html = buildPrintableAuditHtml(audit);
    expect(html).toContain('Modeled layout score');
    expect(html).toContain('Resource Adequacy');
    expect(html).not.toContain('Flight Ready');
    expect(html).not.toContain('Mission Readiness Score');
    expect(html).not.toContain('Modeled Design Score');

    const refsText = ENGINEERING_REFERENCES.map((r) => `${r.title} ${r.context}`).join(' ');
    expect(refsText).not.toContain('Modeled Design Score');
    expect(refsText).not.toContain('Flight Ready');
  });

  it('supports all seven core zones, mission edits, resource shortfalls, and workspace round-trip', () => {
    const store = useHabitatStore.getState();
    store.clearAllZones();

    const requiredSeven = [
      'crew_quarters',
      'exercise',
      'hygiene',
      'galley',
      'work',
      'medical',
      'storage',
    ] as const;
    for (const type of requiredSeven) {
      useHabitatStore.getState().addZone(type);
    }
    expect(requiredSeven.every((type) => useHabitatStore.getState().zones.some((z) => z.type === type))).toBe(true);

    const nhvBefore = useHabitatStore.getState().report.nhvPerCrewM3;
    useHabitatStore.getState().updateMission({ crewSize: 8, durationDays: 240 });
    expect(useHabitatStore.getState().report.nhvPerCrewM3).toBeLessThan(nhvBefore);

    useHabitatStore.getState().initResourcesPreset('open_loop_table1');
    useHabitatStore.getState().updateResources({ storedDryFoodKg: 10 });
    const resState = useHabitatStore.getState();
    expect(resState.report.resources.status).toBe('critical_shortfall');
    expect(resState.report.resources.subsystems.dryFood.shortfallKg).toBeGreaterThan(0);

    const exported = resState.exportWorkspaceJson();
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
    const imported = useHabitatStore.getState().importWorkspaceJson(exported);
    expect(imported.ok).toBe(true);
    expect(useHabitatStore.getState().mission.crewSize).toBe(8);
    expect(useHabitatStore.getState().mission.durationDays).toBe(240);
    expect(
      requiredSeven.every((type) => useHabitatStore.getState().zones.some((z) => z.type === type))
    ).toBe(true);
  });
});
