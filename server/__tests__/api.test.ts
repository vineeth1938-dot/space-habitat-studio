import { afterEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { HABITAT_PRESETS } from '../../src/data/presets';
import { createApp } from '../index';
import { getServerConfig, ServerConfig } from '../config';

function makeTestConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  return getServerConfig({
    adaptionApiKey: 'pt_live_test_secret_key_never_expose_987654',
    adaptionBaseUrl: 'https://api.prod.adaptionlabs.ai',
    adaptionModel: 'deepseek-v4-flash',
    adaptionStackSlug: '',
    finetunedBaseUrl: '',
    finetunedModel: '',
    timeoutMs: 2500,
    rateLimitPerMin: 100,
    dailyCreditBudget: 25,
    allowedOrigins: ['http://localhost:5173'],
    ...overrides,
  });
}

async function startTestServer(app: ReturnType<typeof createApp>['app']) {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
  return { server, url: `http://127.0.0.1:${addr.port}` };
}

describe('Backend AI Proxy, Adaption Client & Security Controls', () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('reports honest unconfigured status (503 on inference, no fake AI responses) when key is absent', async () => {
    const { app } = createApp({
      config: makeTestConfig({ adaptionApiKey: '' }),
    });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    const stRes = await fetch(`${url}/api/ai/status`);
    expect(stRes.status).toBe(200);
    const stJson = (await stRes.json()) as any;
    expect(stJson.backendReachable).toBe(true);
    expect(stJson.adaptionConfigured).toBe(false);
    expect(stJson.mode).toBe('unconfigured');

    const preset = HABITAT_PRESETS[0];
    const copRes = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Why is my compliance score low?',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(copRes.status).toBe(503);
    const copErr = (await copRes.json()) as any;
    expect(copErr.error).toBe('ADAPTION_NOT_CONFIGURED');

    // /api/ai/analyze still returns verified deterministic findings with aiAvailable=false
    const anRes = await fetch(`${url}/api/ai/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(anRes.status).toBe(200);
    const anJson = (await anRes.json()) as any;
    expect(anJson.aiAvailable).toBe(false);
    expect(anJson.findings.length).toBeGreaterThan(0);
    expect(anJson.findings.some((f: any) => f.provenance === 'verified_rule')).toBe(true);
  });

  it('never leaks API keys, enforces CORS, enforces rate limits, and caps payload size', async () => {
    const secret = 'pt_live_ultra_secret_token_should_never_leak_12345';
    const { app } = createApp({
      config: makeTestConfig({
        adaptionApiKey: secret,
        rateLimitPerMin: 2,
      }),
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.includes('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }] }), {
            status: 200,
          });
        }
        return new Response(`Upstream error mentioning ${secret}`, { status: 500 });
      },
    });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    // 1. Disallowed origin gets 403
    const badCors = await fetch(`${url}/api/ai/status`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(badCors.status).toBe(403);

    // 2. Status never contains secret key
    const stRes = await fetch(`${url}/api/ai/status`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    const stText = await stRes.text();
    expect(stText).not.toContain(secret);
    expect(stText).not.toContain('pt_live_');

    // 3. Error from upstream never leaks secret key
    const preset = HABITAT_PRESETS[0];
    const reqInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Why is compliance low?',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    };
    const r1 = await fetch(`${url}/api/ai/copilot`, reqInit);
    expect(r1.status).toBe(502);
    const errText = await r1.text();
    expect(errText).not.toContain(secret);
    expect(errText).toContain('pt_live_[REDACTED]');

    // 4. Rate limit kicks in after 2 requests/min
    await fetch(`${url}/api/ai/copilot`, reqInit);
    const r3 = await fetch(`${url}/api/ai/copilot`, reqInit);
    expect(r3.status).toBe(429);

    // 5. Payload size limit (>256kb -> 413)
    const huge = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'x'.repeat(300_000) }),
    });
    expect(huge.status).toBe(413);
  });

  it('handles upstream timeouts (504), invalid JSON (502), and validates copilot/optimize/NL endpoints', async () => {
    const preset = HABITAT_PRESETS[0];
    let mode: 'valid' | 'bad_json' | 'timeout' = 'valid';

    const { app } = createApp({
      config: makeTestConfig({ timeoutMs: 200 }),
      fetchImpl: async (input, init) => {
        const u = String(input);
        if (u.includes('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }] }), {
            status: 200,
          });
        }
        if (mode === 'timeout') {
          const err = new Error('The operation timed out');
          err.name = 'TimeoutError';
          throw err;
        }
        if (mode === 'bad_json') {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: 'NOT_VALID_JSON' } }],
            }),
            { status: 200 }
          );
        }

        const body = JSON.parse(String(init?.body || '{}'));
        const userMsg = JSON.parse(body.messages[1].content);

        if (u.includes('/chat/completions') && userMsg.task?.includes('Propose strategic')) {
          return new Response(
            JSON.stringify({
              id: 'cmp-opt',
              model: 'deepseek-v4-flash',
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      strategySummary: 'Move Exercise away from sleep bays & clear egress spine.',
                      reasons: ['Isolate 72 dBA ARED noise from Crew Quarters A.'],
                      proposedActions: [
                        {
                          type: 'apply_rule_fix',
                          violationId: 'acoustic-ex-1-cq-1',
                          reason: 'Separate Exercise & ARED',
                        },
                        {
                          type: 'move_zone',
                          zoneId: 'ex-1',
                          x: 99, // Invalid OOB action must be rejected cleanly by validator!
                          y: 99,
                          reason: 'Invalid LLM guess',
                        },
                      ],
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 1200, completion_tokens: 180 },
            }),
            { status: 200 }
          );
        }

        if (u.includes('/chat/completions') && typeof userMsg.prompt === 'string') {
          const incomplete = userMsg.prompt.toLowerCase().includes('missing');
          return new Response(
            JSON.stringify({
              id: 'cmp-nl',
              model: 'deepseek-v4-flash',
              choices: [
                {
                  message: {
                    content: JSON.stringify(
                      incomplete
                        ? {
                            needsClarification: true,
                            missingFields: ['crewSize', 'durationDays', 'gravity'],
                            questions: ['How many astronauts, for how many days, and what destination?'],
                            rationale: 'Missing core mission sizing constraints.',
                          }
                        : {
                            needsClarification: false,
                            missingFields: [],
                            questions: [],
                            rationale: 'Sized 3-deck Mars cylinder for 6 crew over 180 days.',
                            spec: {
                              name: 'Ares 3-Deck Transit',
                              crewSize: 6,
                              durationDays: 180,
                              gravity: '3/8g',
                              hullType: 'rigid_cylinder',
                              decks: 3,
                              priorities: ['privacy', 'storage', 'egress'],
                              extraZones: [],
                            },
                          }
                    ),
                  },
                },
              ],
              usage: { prompt_tokens: 600, completion_tokens: 140 },
            }),
            { status: 200 }
          );
        }

        // Default copilot response
        return new Response(
          JSON.stringify({
            id: 'cmp-cop',
            model: 'deepseek-v4-flash',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer: 'Score is 27/100 due to acoustic overlap and blocked egress.',
                    findings: [
                      {
                        title: 'Exercise abutting Crew Quarters A',
                        description: '72 dBA ARED noise exceeds 50 dBA limit.',
                        severity: 'critical',
                        affectedZoneIds: ['ex-1', 'cq-1'],
                        recommendedSolution: 'Move Exercise ≥ 5.5m away from Crew Quarters.',
                        expectedImprovement: '+12 pts compliance',
                        reference: 'NASA-STD-3001-V2-6.6',
                      },
                    ],
                    recommendedActions: [
                      {
                        type: 'apply_rule_fix',
                        violationId: 'acoustic-ex-1-cq-1',
                        reason: 'Resolve acoustic limit exceedance',
                      },
                    ],
                    references: ['NASA-STD-3001 Vol 2 §6.6'],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 900, completion_tokens: 120 },
          }),
          { status: 200 }
        );
      },
    });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    // 1. Valid copilot flow
    const copOk = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Why is my compliance score low?',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(copOk.status).toBe(200);
    const copData = (await copOk.json()) as any;
    expect(copData.validatedActions.length).toBe(1);
    expect(copData.validatedActions[0].afterScore).toBeGreaterThan(
      copData.validatedActions[0].beforeScore
    );
    expect(copData.credits.sessionRequests).toBe(1);

    // 2. Hybrid optimize validates & rejects invalid LLM actions while delivering verified improvement
    const optOk = await fetch(`${url}/api/ai/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(optOk.status).toBe(200);
    const optData = (await optOk.json()) as any;
    expect(optData.proposal.aiGuidedActionsApplied).toBe(1);
    expect(optData.proposal.aiGuidedActionsRejected).toBe(1);
    expect(optData.proposal.afterReport.score).toBeGreaterThan(
      optData.proposal.beforeReport.score
    );

    // 3. Natural language clarification when requirements are missing
    const nlClarify = await fetch(`${url}/api/ai/generate-habitat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Build me a habitat with missing details' }),
    });
    expect(nlClarify.status).toBe(200);
    const nlClarifyData = (await nlClarify.json()) as any;
    expect(nlClarifyData.status).toBe('needs_clarification');
    expect(nlClarifyData.missingFields.length).toBeGreaterThan(0);

    // 4. Natural language full habitat generation
    const nlGen = await fetch(`${url}/api/ai/generate-habitat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Design a Mars habitat for 6 astronauts for 180 days with 3 decks',
      }),
    });
    expect(nlGen.status).toBe(200);
    const nlGenData = (await nlGen.json()) as any;
    expect(nlGenData.status).toBe('generated');
    expect(nlGenData.candidate.mission.hull.decks).toBe(3);

    // 5. Invalid JSON response -> 502
    mode = 'bad_json';
    const badJsonRes = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Inspect layout',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(badJsonRes.status).toBe(502);

    // 6. Timeout -> 504
    mode = 'timeout';
    const timeoutRes = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Inspect layout timeout',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(timeoutRes.status).toBe(504);
  });
});
