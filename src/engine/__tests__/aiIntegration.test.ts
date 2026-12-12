import { describe, expect, it } from 'vitest';
import { HABITAT_PRESETS } from '../../data/presets';
import {
  buildHabitatEngineeringContext,
  validateAndSimulateAiAction,
} from '../aiActionValidator';
import { evaluateHabitat } from '../ruleEngine';
import { LIVE_SNAPSHOT_ID, useHabitatStore } from '../../store/habitatStore';

describe('Frontend AI Store Integration, Proposal Accept/Reject/Undo & Context Accuracy', () => {
  it('accurately serializes live habitat telemetry & preserves localStorage compatibility', () => {
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
    const st = useHabitatStore.getState();

    const ctx = buildHabitatEngineeringContext(st.mission, st.zones, st.report, {
      activeDeck: st.activeDeck,
    });
    expect((ctx.metrics as any).readinessScore).toBe(st.report.score);
    expect((ctx.activeViolations as any[]).length).toBe(
      st.report.violations.filter((v) => v.severity !== 'PASS').length
    );

    // Snapshots array retains valid mission/zones/report structures cleanly
    const snap = st.saveSnapshot('Compat Test Snap');
    expect(snap.mission.crewSize).toBe(st.mission.crewSize);
    expect(snap.zones.length).toBe(st.zones.length);
  });

  it('applies validated AI recommendations with undo support and AI proposal preview/accept/reject', () => {
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
    const beforeScore = useHabitatStore.getState().report.score;

    const validated = validateAndSimulateAiAction(
      useHabitatStore.getState().mission,
      useHabitatStore.getState().zones,
      {
        type: 'apply_rule_fix',
        violationId: 'contam-hyg-1-galley-1',
        reason: 'Isolate Hygiene UWMS ≥3.0m from Galley',
      },
      0
    );
    expect(validated.valid).toBe(true);

    const applied = useHabitatStore.getState().applyValidatedAiAction(validated);
    expect(applied).toBe(true);
    expect(useHabitatStore.getState().report.score).toBeGreaterThan(beforeScore);

    // Reject & Undo works cleanly
    useHabitatStore.getState().undo();
    expect(useHabitatStore.getState().report.score).toBe(beforeScore);

    // Proposal workflow: setAiProposal -> reject leaves state untouched -> setAiProposal -> accept saves Before Compare snapshot & supports undo
    const optMission = useHabitatStore.getState().mission;
    const origZones = useHabitatStore.getState().zones;
    const origReport = useHabitatStore.getState().report;
    const presetOpt = HABITAT_PRESETS[1];
    const optRep = evaluateHabitat(presetOpt.mission, presetOpt.zones);

    useHabitatStore.getState().setAiProposal({
      id: 'prop-1',
      title: 'Test Proposal',
      strategySummary: 'Move zones cleanly',
      beforeMission: optMission,
      beforeZones: origZones,
      beforeReport: origReport,
      afterMission: presetOpt.mission,
      afterZones: presetOpt.zones,
      afterReport: optRep,
      changes: [],
      reasons: ['Reduce noise'],
      resolvedViolations: [],
      remainingViolations: [],
      aiGuidedActionsApplied: 1,
      aiGuidedActionsRejected: 0,
      disclaimer: 'Notice',
    });
    expect(useHabitatStore.getState().aiProposal).not.toBeNull();
    useHabitatStore.getState().rejectAiProposal();
    expect(useHabitatStore.getState().aiProposal).toBeNull();
    expect(useHabitatStore.getState().report.score).toBe(beforeScore);

    useHabitatStore.getState().setAiProposal({
      id: 'prop-2',
      title: 'Test Accept Proposal',
      strategySummary: 'Adopt clean ISS node zoning',
      beforeMission: optMission,
      beforeZones: origZones,
      beforeReport: origReport,
      afterMission: presetOpt.mission,
      afterZones: presetOpt.zones,
      afterReport: optRep,
      changes: [],
      reasons: ['Reduce noise'],
      resolvedViolations: [],
      remainingViolations: [],
      aiGuidedActionsApplied: 1,
      aiGuidedActionsRejected: 0,
      disclaimer: 'Notice',
    });
    useHabitatStore.getState().acceptAiProposal();
    const afterAccept = useHabitatStore.getState();
    expect(afterAccept.aiProposal).toBeNull();
    expect(afterAccept.report.score).toBe(optRep.score);
    expect(afterAccept.compareIds[1]).toBe(LIVE_SNAPSHOT_ID);

    afterAccept.undo();
    expect(useHabitatStore.getState().report.score).toBe(beforeScore);
  });
});
