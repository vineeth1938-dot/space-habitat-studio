import { beforeEach, describe, expect, it } from 'vitest';
import { useHabitatStore } from '../../store/habitatStore';
import { validateAndSimulateAiAction, buildHybridOptimizationProposal } from '../aiActionValidator';
import { groupLayoutChecks } from '../layoutCheckGroups';
import { buildAuditJsonPayload } from '../../utils/exportReport';

describe('Studio workflow', () => {
  beforeEach(() => {
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
  });

  it('keeps every modeled check in exactly one primary or additional group', () => {
    const { report } = useHabitatStore.getState();
    const { primary, additional } = groupLayoutChecks(report);
    expect(primary.map((group) => group.id)).toEqual(['volume', 'neighbors', 'noise', 'egress']);
    const listed = [...primary.flatMap((group) => group.checks), ...additional];
    expect(listed.map((check) => check.id).sort()).toEqual(report.violations.map((check) => check.id).sort());
    expect(listed.filter((check) => check.severity === 'CRITICAL')).toHaveLength(report.criticalCount);
    expect(primary[1].checks.every((check) => ['CONTAMINATION', 'GEOMETRY'].includes(check.category))).toBe(true);
  });

  it('round trips a Work zone alongside legacy Storage through workspace import and snapshots', () => {
    const starting = useHabitatStore.getState();
    starting.addZone('work');
    const workspace = JSON.parse(useHabitatStore.getState().exportWorkspaceJson());
    const legacyStorage = workspace.zones.find((zone: { type: string }) => zone.type === 'storage');
    legacyStorage.type = 'stowage';
    legacyStorage.label = 'Stowage Reserve';
    expect(starting.importWorkspaceJson(JSON.stringify(workspace)).ok).toBe(true);
    const restored = useHabitatStore.getState();
    expect(restored.zones).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'storage', label: 'Storage Reserve' }),
      expect.objectContaining({ type: 'work', label: 'Workstation' }),
    ]));
    const snapshot = restored.saveSnapshot('Workstation comparison');
    expect(snapshot.zones.some((zone) => zone.type === 'work')).toBe(true);
    const audit = buildAuditJsonPayload(restored.mission, restored.zones, restored.report, restored.weather, restored.stormStress, restored.snapshots);
    expect(JSON.stringify(audit)).toContain('Workstation');
  });

  it('accepts a validated Work addition and rejects a colliding Work placement', () => {
    const { mission } = useHabitatStore.getState();
    const request = { type: 'add_zone', zoneType: 'work', x: 2, y: 2, reason: 'Add a crew console bay' };
    const accepted = validateAndSimulateAiAction(mission, [], request);
    expect(accepted.valid).toBe(true);
    expect(accepted.previewZones?.[0].type).toBe('work');
    expect(validateAndSimulateAiAction(mission, accepted.previewZones!, request).valid).toBe(false);
  });

  it('leaves proposed changes staged, commits a current preview, and rejects stale proposals', () => {
    const before = useHabitatStore.getState();
    const proposal = {
      ...buildHybridOptimizationProposal(before.mission, before.zones, []),
      beforeMission: before.mission,
      beforeZones: before.zones,
    };
    expect(useHabitatStore.getState().zones).toBe(before.zones);
    expect(before.acceptAiProposal(proposal)).toBe(true);
    const applied = useHabitatStore.getState();
    expect(applied.zones).toEqual(proposal.afterZones);
    applied.undo();
    expect(useHabitatStore.getState().zones).toEqual(before.zones);
    before.updateMission({ durationDays: before.mission.durationDays + 1 });
    expect(before.acceptAiProposal(proposal)).toBe(false);
    expect(useHabitatStore.getState().mission.durationDays).toBe(before.mission.durationDays + 1);
  });
});
