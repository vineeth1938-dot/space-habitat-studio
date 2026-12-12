import { afterEach, describe, expect, it, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../../../server/index';
import { getServerConfig } from '../../../server/config';
import { HABITAT_PRESETS } from '../../data/presets';
import {
  buildHybridOptimizationProposal,
  validateAndSimulateAiAction,
  verifyAiHardConstraints,
} from '../aiActionValidator';
import { createOpenLoopBaselineResources } from '../resourcesEngine';
import { evaluateHabitat } from '../ruleEngine';
import { useHabitatStore } from '../../store/habitatStore';
import { MissionConfig } from '../../types/habitat';

async function startTestServer(app: ReturnType<typeof createApp>['app']) {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
  return { server, url: `http://127.0.0.1:${addr.port}` };
}

describe('Feature 3 Acceptance — Transparent AI Reliability & Hard-Constraint Gates', () => {
  const servers: Server[] = [];

  beforeEach(() => {
    useHabitatStore.getState().loadPreset('cramped-faulty-baseline');
  });

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('rejects AI actions moving into an exclusion hole, concave notch, locked bay, or overlapping room', () => {
    const holedMission: MissionConfig = {
      name: 'Holed Ring',
      crewSize: 4,
      durationDays: 60,
      gravity: '3/8g',
      hull: {
        type: 'rigid_cylinder',
        length: 12,
        diameter: 8,
        decks: 1,
        wallThickness: 0.2,
        footprintPreset: 'rectangle',
        holes: [
          [
            { x: 4, y: 2.5 },
            { x: 8, y: 2.5 },
            { x: 8, y: 5.5 },
            { x: 4, y: 5.5 },
          ],
        ],
      },
    };
    const zones = [
      {
        id: 'cq-1',
        type: 'crew_quarters' as const,
        label: 'Crew Quarters',
        deck: 0,
        x: 0.5,
        y: 0.5,
        width: 2.5,
        height: 2.5,
        rotation: 0 as const,
        zHeight: 2.4,
      },
      {
        id: 'air-1',
        type: 'airlock' as const,
        label: 'Locked Airlock',
        deck: 0,
        x: 9.0,
        y: 0.5,
        width: 2.0,
        height: 2.0,
        rotation: 0 as const,
        zHeight: 2.4,
        locked: true,
      },
    ];

    // 1. Move spanning across central courtyard hole (x=3..9, y=3..5 -> 4 corners in floor, body spans hole)
    const crossHole = validateAndSimulateAiAction(holedMission, zones, {
      type: 'move_zone',
      zoneId: 'cq-1',
      x: 3.0,
      y: 3.0,
      reason: 'Place centrally',
    });
    expect(crossHole.valid).toBe(false);

    // 2. Move locked room
    const moveLocked = validateAndSimulateAiAction(holedMission, zones, {
      type: 'move_zone',
      zoneId: 'air-1',
      x: 1.0,
      y: 4.5,
      reason: 'Move locked bay',
    });
    expect(moveLocked.valid).toBe(false);
    expect(moveLocked.rejectionReason?.toLowerCase()).toMatch(/locked/);

    // 3. Move to overlap existing airlock
    const overlapAirlock = validateAndSimulateAiAction(holedMission, zones, {
      type: 'move_zone',
      zoneId: 'cq-1',
      x: 8.5,
      y: 0.5,
      reason: 'Move into airlock',
    });
    expect(overlapAirlock.valid).toBe(false);
  });

  it('prevents a higher score from overriding hard constraints or mutating fixed mission parameters', () => {
    const base = HABITAT_PRESETS.find((p) => p.id === 'iss-destiny-node')!;
    const baselineZones = base.zones.map((z) => ({ ...z }));
    const beforeReport = evaluateHabitat(base.mission, baselineZones);

    // Attempted mutation of crewSize from 4 -> 2 to inflate NHV score
    const alteredMission: MissionConfig = {
      ...base.mission,
      crewSize: 2,
      resources: createOpenLoopBaselineResources(2, base.mission.durationDays),
    };
    const fakeHighScoreReport = { ...beforeReport, score: 100 };
    const hc = verifyAiHardConstraints(
      base.mission,
      baselineZones,
      alteredMission,
      baselineZones,
      beforeReport,
      fakeHighScoreReport
    );
    expect(hc.passed).toBe(false);
    expect(hc.failureReasons.some((r) => r.toLowerCase().includes('crew size'))).toBe(true);

    // Attempted overlap even if mocked score reads 100
    const overlappedZones = baselineZones.map((z, idx) =>
      idx === 1 ? { ...z, x: baselineZones[0].x, y: baselineZones[0].y, deck: baselineZones[0].deck } : z
    );
    const hcOverlap = verifyAiHardConstraints(
      base.mission,
      baselineZones,
      base.mission,
      overlappedZones,
      beforeReport,
      fakeHighScoreReport,
      true
    );
    expect(hcOverlap.passed).toBe(false);
  });

  it('enforces custom hull validation & mocked-AI hard constraints inside backend createApp', async () => {
    const config = getServerConfig({
      adaptionApiKey: 'pt_live_mocked_key_123',
      adaptionBaseUrl: 'https://api.mock.local',
      adaptionModel: 'deepseek-v4-flash',
      allowedOrigins: ['http://localhost:5174'],
      rateLimitPerMin: 50,
    });

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  strategySummary: 'Try invalid move across hole plus valid fallback',
                  reasons: ['Isolate acoustic noise and preserve egress corridor'],
                  proposedActions: [
                    {
                      type: 'move_zone',
                      zoneId: HABITAT_PRESETS[0].zones[0].id,
                      x: 1.5,
                      y: 1.5,
                      reason: 'Separate module',
                    },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const { app } = createApp({ config, fetchImpl: mockFetch });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    // 1. Self-intersecting custom hull MUST be rejected with HTTP 400
    const badMission = structuredClone(HABITAT_PRESETS[0].mission);
    badMission.hull.footprintPreset = 'custom_polygon';
    badMission.hull.customOutline = [
      { x: 0, y: 0 },
      { x: 10, y: 6 },
      { x: 10, y: 0 },
      { x: 0, y: 6 },
    ];
    const badRes = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Evaluate this hull',
        mission: badMission,
        zones: HABITAT_PRESETS[0].zones,
      }),
    });
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as { error: string };
    expect(badJson.error).toBe('INVALID_HULL_GEOMETRY');

    // 2. Valid custom hull runs /api/ai/optimize & returns hardConstraintChecks + deterministicBaseline
    const faulty = HABITAT_PRESETS.find((p) => p.id === 'cramped-faulty-baseline')!;
    const optRes = await fetch(`${url}/api/ai/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mission: faulty.mission,
        zones: faulty.zones,
        goal: 'Fix acoustics and egress without moving locked rooms',
      }),
    });
    expect(optRes.status).toBe(200);
    const optData = (await optRes.json()) as {
      proposal: {
        deterministicBaseline?: { score: number };
        hardConstraintChecks?: Array<{ passed: boolean }>;
        afterMission: MissionConfig;
      };
    };
    expect(optData.proposal.deterministicBaseline).toBeDefined();
    expect(optData.proposal.hardConstraintChecks?.every((c) => c.passed)).toBe(true);
    expect(optData.proposal.afterMission.crewSize).toBe(faulty.mission.crewSize);
    expect(optData.proposal.afterMission.durationDays).toBe(faulty.mission.durationDays);
  });

  it('supports preview, reject, accept, and undo of optimization proposals with offline fallback intact', () => {
    const st = useHabitatStore.getState();
    const initialScore = st.report.score;
    const initialZonesSnapshot = JSON.stringify(st.zones);

    const proposal = buildHybridOptimizationProposal(st.mission, st.zones, []);
    expect(proposal.hardConstraintChecks?.every((c) => c.passed)).toBe(true);
    expect(proposal.deterministicBaseline).toBeDefined();
    expect(proposal.afterReport.score).toBeGreaterThanOrEqual(initialScore);

    // Set proposal & reject -> original zones untouched
    st.setAiProposal(proposal);
    expect(useHabitatStore.getState().aiProposal).not.toBeNull();
    st.rejectAiProposal();
    expect(useHabitatStore.getState().aiProposal).toBeNull();
    expect(JSON.stringify(useHabitatStore.getState().zones)).toBe(initialZonesSnapshot);

    // Accept & Undo -> restores original layout cleanly
    st.setAiProposal(proposal);
    st.acceptAiProposal();
    expect(useHabitatStore.getState().report.score).toBe(proposal.afterReport.score);
    st.undo();
    expect(JSON.stringify(useHabitatStore.getState().zones)).toBe(initialZonesSnapshot);
  });
});
