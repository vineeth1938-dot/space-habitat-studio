import { beforeEach, describe, expect, it } from 'vitest';
import { estimateBunkCapacity } from '../ruleEngine';
import { useHabitatStore } from '../../store/habitatStore';
import { buildAuditJsonPayload, buildPrintableAuditHtml } from '../../utils/exportReport';

describe('Live mission updates, automatic missing-module optimization, and crash-free hardening', () => {
  beforeEach(() => {
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
  });

  it('updates NHV/crew, crew support checks, and coalesced undo history live on rapid Crew & Duration edits', () => {
    const start = useHabitatStore.getState();
    const startPastLen = start.past.length;
    const startCrew = start.mission.crewSize;
    const startNhv = start.report.nhvPerCrewM3;

    // Rapid stepper burst (4 -> 5 -> 6 -> 7 -> 8) updates report immediately on every step
    for (const nextCrew of [5, 6, 7, 8]) {
      useHabitatStore.getState().updateMission({ crewSize: nextCrew });
      expect(useHabitatStore.getState().mission.crewSize).toBe(nextCrew);
    }

    const atEight = useHabitatStore.getState();
    expect(atEight.report.nhvPerCrewM3).toBeLessThan(startNhv);
    expect(atEight.report.violations.some((v) => v.id === 'support-bunks' && v.severity === 'CRITICAL')).toBe(true);
    // Coalesced rapid edits push only 1 history entry so 1 Undo restores original 4-crew state
    expect(atEight.past.length).toBe(startPastLen + 1);

    // No-op duplicate updateMission does not mutate state or history
    const prevReportRef = atEight.report;
    atEight.updateMission({ crewSize: 8 });
    expect(useHabitatStore.getState().report).toBe(prevReportRef);

    // Single Undo restores initial 4-crew baseline
    useHabitatStore.getState().undo();
    expect(useHabitatStore.getState().mission.crewSize).toBe(startCrew);
  });

  it('automatically synthesizes missing bunks & hygiene when Crew increases from 4 -> 8 and Auto-Optimize runs', () => {
    const store = useHabitatStore.getState();
    store.updateHull({ decks: 2 });
    useHabitatStore.getState().updateMission({ crewSize: 8, durationDays: 180 });

    const beforeOpt = useHabitatStore.getState();
    expect(beforeOpt.report.violations.some((v) => v.id === 'support-bunks')).toBe(true);

    beforeOpt.runAutoOptimize();
    const afterOpt = useHabitatStore.getState();

    const totalBunks = afterOpt.zones
      .filter((z) => z.type === 'crew_quarters')
      .reduce((acc, z) => acc + estimateBunkCapacity(z), 0);
    expect(totalBunks).toBeGreaterThanOrEqual(8);
    expect(afterOpt.zones.filter((z) => z.type === 'hygiene').length).toBeGreaterThanOrEqual(2);
    expect(afterOpt.lastOptimization?.addedZonesCount).toBeGreaterThan(0);
    expect(afterOpt.report.score).toBeGreaterThan(beforeOpt.report.score);
    expect(afterOpt.report.egress.overallReachable).toBe(true);
    expect(afterOpt.lastOptimization!.elapsedMs).toBeLessThan(250);
  });

  it('builds and optimizes a full compliant habitat automatically even from an empty 0-zone canvas', () => {
    const store = useHabitatStore.getState();
    store.clearAllZones();
    expect(useHabitatStore.getState().zones).toHaveLength(0);
    expect(useHabitatStore.getState().report.score).toBe(0);

    useHabitatStore.getState().runAutoOptimize();
    const built = useHabitatStore.getState();

    expect(built.zones.length).toBeGreaterThanOrEqual(8);
    expect(built.lastOptimization?.addedZonesCount).toBe(built.zones.length);
    expect(built.report.score).toBeGreaterThanOrEqual(90);
    expect(built.report.criticalCount).toBe(0);
    expect(built.report.egress.overallReachable).toBe(true);

    // Revert optimization restores the empty canvas cleanly
    built.revertOptimization();
    expect(useHabitatStore.getState().zones).toHaveLength(0);
  });

  it('flags tight outer-hull volume for 12 crew and resolves it cleanly via expandHullAndOptimize + Undo', () => {
    const store = useHabitatStore.getState();
    store.updateMission({ crewSize: 12, durationDays: 180 });
    const origHull = structuredClone(useHabitatStore.getState().mission.hull);

    useHabitatStore.getState().runAutoOptimize();
    const cramped = useHabitatStore.getState();
    expect(cramped.lastOptimization?.hullCapacityNotice).toBeTruthy();

    cramped.expandHullAndOptimize();
    const expanded = useHabitatStore.getState();
    expect(expanded.report.nhvPerCrewM3).toBeGreaterThanOrEqual(expanded.report.requiredNhvPerCrewM3);
    expect(expanded.report.criticalCount).toBe(0);
    expect(expanded.report.score).toBeGreaterThan(cramped.report.score);

    // Revert restores both the original hull geometry and pre-expansion zones
    expanded.revertOptimization();
    expect(useHabitatStore.getState().mission.hull).toEqual(origHull);
  });

  it('survives active failure drills, breached-zone deletion, 0-zone exports, and malformed JSON imports without crashing', () => {
    const store = useHabitatStore.getState();

    // Start hull breach drill, select a zone, then delete that exact breached zone
    store.startDrill('hull_breach');
    const breachedId = useHabitatStore.getState().breachedZoneId;
    expect(breachedId).toBeTruthy();
    if (breachedId) {
      useHabitatStore.getState().deleteZone(breachedId);
    }
    expect(useHabitatStore.getState().zones.some((z) => z.id === breachedId)).toBe(false);
    expect(useHabitatStore.getState().breachRect).not.toBeNull();

    // Clear all zones mid-drill and export reports on 0 zones
    useHabitatStore.getState().clearAllZones();
    const emptyState = useHabitatStore.getState();
    const payload = buildAuditJsonPayload(
      emptyState.mission,
      emptyState.zones,
      emptyState.report,
      emptyState.weather,
      emptyState.stormStress,
      emptyState.snapshots
    );
    const html = buildPrintableAuditHtml(payload);
    expect(html).toContain('Modeled layout score');

    // Malformed imports return structured errors instead of throwing
    expect(emptyState.importWorkspaceJson('{not valid json').ok).toBe(false);
    expect(emptyState.importWorkspaceJson(JSON.stringify({ mission: null, zones: 'bad' })).ok).toBe(false);

    useHabitatStore.getState().endDrill();
    expect(useHabitatStore.getState().activeDrill).toBe('none');
  });
});
