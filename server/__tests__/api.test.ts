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

  it('supports Hosted Adaption Inference Stack mode (/api/v1/responses + file_search + REST output parsing)', async () => {
    const preset = HABITAT_PRESETS[0];
    let capturedUrl = '';
    let capturedBody: any = null;

    const { app } = createApp({
      config: makeTestConfig({
        adaptionStackSlug: 'space-habitat-engineer',
        adaptionRetrievalDatasetIds: ['0cf493d8-2420-421e-bbc6-8bf146cda15b'],
        adaptionModel: 'gemma-4-31b-it',
      }),
      fetchImpl: async (input, init) => {
        const u = String(input);
        if (u.includes('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'gemma-4-31b-it' }] }), { status: 200 });
        }
        capturedUrl = u;
        capturedBody = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            id: 'resp_mock_stack_1',
            model: 'stack/space-habitat-engineer',
            output: [
              { id: 'fs_1', type: 'file_search_call', status: 'completed' },
              {
                id: 'msg_1',
                type: 'message',
                content: [
                  {
                    type: 'output_text',
                    text: JSON.stringify({
                      answer: 'Retrieved NASA-STD-3001-V2-6.6 limit (<=50 dBA) for Crew Quarters.',
                      findings: [
                        {
                          title: 'Exercise Acoustic Violation',
                          description: 'ex-1 exceeds 50 dBA sleep limit.',
                          severity: 'critical',
                          affectedZoneIds: ['ex-1', 'cq-1'],
                          recommendedSolution: 'Separate Exercise from Crew Quarters.',
                          expectedImprovement: 'Resolves NASA-STD-3001-V2-6.6',
                          reference: 'NASA-STD-3001-V2-6.6',
                        },
                      ],
                      recommendedActions: [
                        {
                          type: 'apply_rule_fix',
                          violationId: 'acoustic-ex-1-cq-1',
                          reason: 'Fix sleep acoustics via retrieved threshold',
                        },
                      ],
                      references: ['NASA-STD-3001-V2-6.6'],
                    }),
                  },
                ],
              },
            ],
            usage: { input_tokens: 1200, completion_tokens: 150, output_tokens: 150 },
          }),
          { status: 200 }
        );
      },
    });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    const stRes = await fetch(`${url}/api/ai/status`);
    const stJson = (await stRes.json()) as any;
    expect(stJson.mode).toBe('stack');
    expect(stJson.activeModel).toBe('stack/space-habitat-engineer');

    const copRes = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Check sleep acoustics against retrieved NASA-STD-3001 guidelines.',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(copRes.status).toBe(200);
    const copJson = (await copRes.json()) as any;
    expect(capturedUrl).toContain('/api/v1/responses');
    expect(capturedBody.model).toBe('stack/space-habitat-engineer');
    expect(capturedBody.tools).toEqual([
      { type: 'file_search', dataset_ids: ['0cf493d8-2420-421e-bbc6-8bf146cda15b'] },
    ]);
    expect(copJson.usage.endpoint).toBe('responses');
    expect(copJson.validatedActions.length).toBe(1);
    expect(copJson.validatedActions[0].afterScore).toBeGreaterThan(copJson.validatedActions[0].beforeScore);
  });

  it('normalizes uppercase/variant LLM severities and ignores blank chat history entries on /api/ai/copilot', async () => {
    const preset = HABITAT_PRESETS[0];
    let capturedBodyRaw = '';

    const { app } = createApp({
      config: makeTestConfig({
        adaptionStackSlug: 'space-habitat-engineer',
        adaptionRetrievalDatasetIds: ['0cf493d8-2420-421e-bbc6-8bf146cda15b'],
        adaptionModel: 'gemma-4-31b-it',
      }),
      fetchImpl: async (input, init) => {
        if (String(input).includes('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'gemma-4-31b-it' }] }), { status: 200 });
        }
        capturedBodyRaw = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            id: 'resp_mock_norm_1',
            model: 'stack/space-habitat-engineer',
            output: [
              {
                id: 'msg_1',
                type: 'message',
                content: [
                  {
                    type: 'output_text',
                    text: JSON.stringify({
                      answer: 'Upper-case severity and null arrays are normalized safely.',
                      findings: [
                        {
                          title: 'Sleep Noise Hazard',
                          description: 'Exercise exceeds sleep threshold.',
                          severity: 'CRITICAL',
                          affectedZoneIds: null,
                          recommendedSolution: 'Move Exercise further aft.',
                          expectedImprovement: 'Reduces sleep dBA below 50 dBA.',
                          reference: null,
                        },
                        {
                          title: 'Circulation Advisory',
                          description: 'Aisle narrows near stowage.',
                          severity: 'Warning',
                          affectedZoneIds: ['ex-1'],
                          recommendedSolution: 'Keep 0.90m clear path.',
                          expectedImprovement: 'Improves egress flow.',
                        },
                      ],
                      recommendedActions: null,
                      references: null,
                    }),
                  },
                ],
              },
            ],
            usage: { input_tokens: 900, completion_tokens: 120, output_tokens: 120 },
          }),
          { status: 200 }
        );
      },
    });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    const copRes = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Where should I move the Exercise bay?',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
        history: [
          { role: 'user', content: 'Why is my compliance score low?' },
          { role: 'assistant', content: '' },
        ],
      }),
    });
    expect(copRes.status).toBe(200);
    const copJson = (await copRes.json()) as any;
    expect(copJson.findings).toHaveLength(2);
    expect(copJson.findings[0].severity).toBe('critical');
    expect(copJson.findings[1].severity).toBe('medium');
    expect(copJson.validatedActions).toEqual([]);
    expect(capturedBodyRaw).toContain('Why is my compliance score low?');
    expect(capturedBodyRaw).not.toMatch(/\\"assistant\\",\\"content\\":\\"\\"/);
    expect(capturedBodyRaw).not.toMatch(/"role":"assistant","content":""/);
  });

  it('allocates >=8192 tokens for DeepSeek low reasoning and retries cleanly if reasoning consumes content', async () => {
    const preset = HABITAT_PRESETS[0];
    const capturedCalls: Array<{ reasoning_effort?: string; max_tokens?: number }> = [];

    const { app } = createApp({
      config: makeTestConfig({
        adaptionModel: 'deepseek-v4-flash',
        adaptionReasoningEffort: 'low',
      }),
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        capturedCalls.push({
          reasoning_effort: body.reasoning_effort,
          max_tokens: body.max_tokens,
        });
        if (capturedCalls.length === 1) {
          return new Response(
            JSON.stringify({
              id: 'ds-empty-1',
              model: 'deepseek-v4-flash',
              choices: [
                {
                  finish_reason: 'length',
                  message: { content: '', reasoning_content: 'Long CoT trace...' },
                },
              ],
              usage: { prompt_tokens: 400, completion_tokens: 8192 },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            id: 'ds-recovered-2',
            model: 'deepseek-v4-flash',
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    answer: 'Recovered cleanly with reasoning_effort=none retry.',
                    findings: [],
                    recommendedActions: [],
                    references: ['NASA-STD-3001-V2-6.6'],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 400, completion_tokens: 180 },
          }),
          { status: 200 }
        );
      },
    });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    const res = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Audit acoustics.',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.answer).toContain('Recovered cleanly');
    expect(capturedCalls).toEqual([
      { reasoning_effort: 'low', max_tokens: 8192 },
      { reasoning_effort: 'none', max_tokens: 8192 },
    ]);
  });

  it('routes complex tasks to ADAPTION_COMPLEX_MODEL with automatic fallback to primary Stack', async () => {
    const preset = HABITAT_PRESETS[0];
    const routedCalls: Array<{ url: string; model: string; reasoning_effort?: string }> = [];
    let failComplexModel = false;

    const { app } = createApp({
      config: makeTestConfig({
        adaptionStackSlug: 'space-habitat-engineer',
        adaptionRetrievalDatasetIds: ['0cf493d8-2420-421e-bbc6-8bf146cda15b'],
        adaptionModel: 'gemma-4-31b-it',
        adaptionComplexModel: 'deepseek-v4-flash',
        adaptionReasoningEffort: 'none',
      }),
      fetchImpl: async (input, init) => {
        const u = String(input);
        const body = JSON.parse(String(init?.body ?? '{}'));
        routedCalls.push({
          url: u,
          model: String(body.model || ''),
          reasoning_effort: body.reasoning_effort,
        });

        if (body.model === 'deepseek-v4-flash') {
          if (failComplexModel) {
            return new Response('Simulated complex timeout/failure', { status: 503 });
          }
          return new Response(
            JSON.stringify({
              id: 'cmp-opt-ds',
              model: 'deepseek-v4-flash',
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      strategySummary: 'Routed to DeepSeek for complex layout optimization.',
                      reasons: ['Resolve sleep acoustics via NASA-STD-3001-V2-6.6'],
                      proposedActions: [
                        {
                          type: 'apply_rule_fix',
                          violationId: 'acoustic-ex-1-cq-1',
                          reason: 'Separate noisy exercise zone',
                        },
                      ],
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 700, completion_tokens: 150 },
            }),
            { status: 200 }
          );
        }

        // Primary Stack Responses API response (copilot & optimize fallback)
        const isOptimizeCall = String(body.input || '').includes('Propose strategic zone moves');
        const payloadObj = isOptimizeCall
          ? {
              strategySummary: 'Fallback to Stack succeeded seamlessly.',
              reasons: ['Primary Stack took over automatically'],
              proposedActions: [],
            }
          : {
              answer: 'Copilot stayed on primary Stack.',
              findings: [],
              recommendedActions: [],
              references: [],
            };

        return new Response(
          JSON.stringify({
            id: 'resp-stack-1',
            model: 'stack/space-habitat-engineer',
            output: [
              {
                id: 'msg_1',
                type: 'message',
                content: [{ type: 'output_text', text: JSON.stringify(payloadObj) }],
              },
            ],
            usage: { input_tokens: 500, output_tokens: 90 },
          }),
          { status: 200 }
        );
      },
    });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    // 1. Standard copilot stays on primary Stack
    const copRes = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Quick Q&A',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(copRes.status).toBe(200);
    expect(routedCalls[0]?.model).toBe('stack/space-habitat-engineer');

    // 2. Complex /optimize routes to DeepSeek V4 Flash with reasoning_effort=none
    const optRes = await fetch(`${url}/api/ai/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(optRes.status).toBe(200);
    const optJson = (await optRes.json()) as any;
    expect(optJson.proposal.usage.model).toBe('deepseek-v4-flash');
    expect(routedCalls[1]).toMatchObject({
      model: 'deepseek-v4-flash',
      reasoning_effort: 'none',
    });

    // 3. If DeepSeek fails, /optimize automatically falls back to primary Stack
    failComplexModel = true;
    const fbRes = await fetch(`${url}/api/ai/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(fbRes.status).toBe(200);
    const fbJson = (await fbRes.json()) as any;
    expect(fbJson.proposal.strategySummary).toContain('Fallback to Stack succeeded');
    expect(fbJson.proposal.usage.model).toBe('stack/space-habitat-engineer');
  });

  it('supports local fine-tuned Ollama/vLLM mode without cloud API keys and normalizes /v1 URL suffixes', async () => {
    const preset = HABITAT_PRESETS[0];
    const urlsCalled: string[] = [];

    const { app } = createApp({
      config: makeTestConfig({
        adaptionApiKey: '',
        finetunedBaseUrl: 'http://127.0.0.1:11434/v1',
        finetunedModel: 'space-habitat-qwen35-4b-ft',
      }),
      fetchImpl: async (input) => {
        const u = String(input);
        urlsCalled.push(u);
        if (u.endsWith('/v1/models')) {
          return new Response(
            JSON.stringify({ data: [{ id: 'space-habitat-qwen35-4b-ft' }] }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            id: 'local-ft-1',
            model: 'space-habitat-qwen35-4b-ft',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer: 'Local RTX 5060 fine-tuned model online with zero cloud credits.',
                    findings: [],
                    recommendedActions: [],
                    references: ['NASA-STD-3001-V2-6.6'],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 550, completion_tokens: 80 },
          }),
          { status: 200 }
        );
      },
    });
    const { server, url } = await startTestServer(app);
    servers.push(server);

    const stRes = await fetch(`${url}/api/ai/status`);
    expect(stRes.status).toBe(200);
    const stJson = (await stRes.json()) as any;
    expect(stJson.mode).toBe('finetuned');
    expect(stJson.activeModel).toBe('space-habitat-qwen35-4b-ft');
    expect(stJson.adaptionReachable).toBe(true);

    const copRes = await fetch(`${url}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Status check?',
        mission: preset.mission,
        zones: preset.zones,
        activeDeck: 0,
      }),
    });
    expect(copRes.status).toBe(200);
    const copJson = (await copRes.json()) as any;
    expect(copJson.usage.endpoint).toBe('finetuned');
    expect(urlsCalled).toEqual([
      'http://127.0.0.1:11434/v1/models',
      'http://127.0.0.1:11434/v1/chat/completions',
    ]);
  });
});
