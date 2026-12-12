import fs from 'node:fs';
import path from 'node:path';
import { HABITAT_PRESETS } from '../../src/data/presets';
import { autoOptimizeLayout } from '../../src/engine/autoOptimize';
import { getRectOverlapArea, isRectInsideHull } from '../../src/engine/hullMath';
import { evaluateHabitat } from '../../src/engine/ruleEngine';
import {
  AiCompareExplainResponse,
  AiOptimizeResponse,
  AiServiceStatus,
  CopilotResponse,
  NlGenerateResponse,
  SafetyAnalysisResponse,
} from '../../src/types/ai';
import { ZoneNode } from '../../src/types/habitat';

const BASE = (process.env.AI_BACKEND_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');

async function requestJson<T>(method: 'GET' | 'POST', apiPath: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${apiPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status} on ${method} ${apiPath} returned non-JSON: ${text.slice(0, 300)}`);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${method} ${apiPath}: ${JSON.stringify(json)}`);
  }
  return json as T;
}

function assertZonesValidGeom(label: string, zones: ZoneNode[], mission: typeof HABITAT_PRESETS[0]['mission']) {
  for (const z of zones) {
    if (!isRectInsideHull(z.x, z.y, z.width, z.height, mission.hull)) {
      throw new Error(`${label}: Zone ${z.id} outside hull bounds`);
    }
  }
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      if (getRectOverlapArea(zones[i], zones[j]) > 0.02) {
        throw new Error(`${label}: Overlapping zones ${zones[i].id} & ${zones[j].id}`);
      }
    }
  }
}

async function main() {
  const baseline = HABITAT_PRESETS[0]; // Cramped Faulty Baseline (1 deck, score 27)
  const starship = HABITAT_PRESETS[4]; // Starship / Deep-Space 3-Deck Hab (3 decks)

  console.log('[1/6] Checking GET /api/ai/status...');
  const status = await requestJson<AiServiceStatus>('GET', '/api/ai/status');
  if (!status.backendReachable || !status.adaptionConfigured || !status.adaptionReachable) {
    throw new Error(`Live status check failed: ${JSON.stringify(status)}`);
  }

  console.log('[2/6] Checking POST /api/ai/copilot (1-deck Baseline & 3-deck Starship)...');
  const copilot1d = await requestJson<CopilotResponse>('POST', '/api/ai/copilot', {
    question: 'Why is my compliance score so low (27/100) and where should I move the Exercise room?',
    mission: baseline.mission,
    zones: baseline.zones,
    activeDeck: 0,
    history: [],
  });
  if (!copilot1d.answer || copilot1d.usage.outputTokens <= 0) {
    throw new Error(`Copilot 1D invalid response: ${JSON.stringify(copilot1d)}`);
  }

  const copilot3d = await requestJson<CopilotResponse>('POST', '/api/ai/copilot', {
    question:
      'Evaluate this 3-deck deep-space habitat for 6 crew over 500 days. Assess deck zoning, acoustics, and emergency egress.',
    mission: starship.mission,
    zones: starship.zones,
    activeDeck: 2,
    history: [],
  });
  if (!copilot3d.answer || copilot3d.usage.outputTokens <= 0) {
    throw new Error(`Copilot 3D invalid response: ${JSON.stringify(copilot3d)}`);
  }

  console.log('[3/6] Checking POST /api/ai/analyze (1-deck & 3-deck)...');
  const analyze1d = await requestJson<SafetyAnalysisResponse>('POST', '/api/ai/analyze', {
    mission: baseline.mission,
    zones: baseline.zones,
    activeDeck: 0,
  });
  if (!analyze1d.aiAvailable || !analyze1d.usage) {
    throw new Error(`Analyze 1D did not use live Adaption AI: ${JSON.stringify(analyze1d)}`);
  }

  const analyze3d = await requestJson<SafetyAnalysisResponse>('POST', '/api/ai/analyze', {
    mission: starship.mission,
    zones: starship.zones,
    activeDeck: 1,
  });
  if (!analyze3d.aiAvailable || !analyze3d.usage) {
    throw new Error(`Analyze 3D did not use live Adaption AI: ${JSON.stringify(analyze3d)}`);
  }

  console.log('[4/6] Checking POST /api/ai/optimize (1-deck Baseline)...');
  const optimize1d = await requestJson<AiOptimizeResponse>('POST', '/api/ai/optimize', {
    mission: baseline.mission,
    zones: baseline.zones,
    activeDeck: 0,
    goal: 'Maximize NASA-STD-3001 readiness score, sleep acoustics, and central emergency egress corridor.',
  });
  const prop = optimize1d.proposal;
  if (!prop.usage || prop.afterReport.score <= prop.beforeReport.score) {
    throw new Error(`Optimize 1D failed to improve or use live AI: ${JSON.stringify(prop)}`);
  }
  assertZonesValidGeom('optimize1d', prop.afterZones, prop.afterMission);

  console.log('[5/6] Checking POST /api/ai/generate-habitat (detailed + underspecified)...');
  const nlDetailed = await requestJson<NlGenerateResponse>('POST', '/api/ai/generate-habitat', {
    prompt:
      'Design a Mars surface habitat for 6 astronauts for a 180-day mission with 3 decks, prioritizing sleep privacy, efficient storage, and emergency egress.',
  });
  if (
    nlDetailed.status !== 'generated' ||
    !nlDetailed.candidate ||
    nlDetailed.candidate.mission.crewSize !== 6 ||
    nlDetailed.candidate.mission.durationDays !== 180 ||
    nlDetailed.candidate.mission.hull.decks !== 3 ||
    nlDetailed.candidate.mission.gravity !== '3/8g'
  ) {
    throw new Error(`NL Generate detailed failed: ${JSON.stringify(nlDetailed)}`);
  }
  assertZonesValidGeom('nlDetailed', nlDetailed.candidate.zones, nlDetailed.candidate.mission);

  const nlUnderspec = await requestJson<NlGenerateResponse>('POST', '/api/ai/generate-habitat', {
    prompt: 'Design a nice space habitat for astronauts.',
  });
  if (
    nlUnderspec.status !== 'needs_clarification' ||
    !nlUnderspec.questions ||
    nlUnderspec.questions.length === 0
  ) {
    throw new Error(`NL Generate underspecified should request clarifications: ${JSON.stringify(nlUnderspec)}`);
  }

  console.log('[6/6] Checking POST /api/ai/compare-explain...');
  const optBaseline = autoOptimizeLayout(baseline.mission, baseline.zones, 42);
  const compare = await requestJson<AiCompareExplainResponse>('POST', '/api/ai/compare-explain', {
    baseline: {
      name: baseline.name,
      mission: baseline.mission,
      zones: baseline.zones,
    },
    candidate: {
      name: `${baseline.name} (Optimized)`,
      mission: baseline.mission,
      zones: optBaseline.zones,
    },
  });
  if (!compare.verdictSummary || compare.keyImprovements.length === 0 || !compare.usage) {
    throw new Error(`Compare explain invalid: ${JSON.stringify(compare)}`);
  }

  const finalStatus = await requestJson<AiServiceStatus>('GET', '/api/ai/status');
  const baselineEval = evaluateHabitat(baseline.mission, baseline.zones);

  const report = {
    verifiedAtUtc: new Date().toISOString(),
    backendUrl: BASE,
    status: {
      activeModel: status.activeModel,
      mode: status.mode,
      availableModelsCount: status.availableModels.length,
      availableModels: status.availableModels,
    },
    endpoints: {
      copilot1Deck: {
        usage: copilot1d.usage,
        answerPreview: copilot1d.answer.slice(0, 260),
        findingsCount: copilot1d.findings.length,
        validatedActionsCount: copilot1d.validatedActions.length,
        rejectedActionsCount: copilot1d.rejectedActions.length,
        references: copilot1d.references,
      },
      copilot3Deck: {
        usage: copilot3d.usage,
        answerPreview: copilot3d.answer.slice(0, 260),
        findingsCount: copilot3d.findings.length,
        validatedActionsCount: copilot3d.validatedActions.length,
        rejectedActionsCount: copilot3d.rejectedActions.length,
        references: copilot3d.references,
      },
      analyze1Deck: {
        usage: analyze1d.usage,
        summaryPreview: analyze1d.summary.slice(0, 220),
        findingsByProvenance: {
          verified_rule: analyze1d.findings.filter((f) => f.provenance === 'verified_rule').length,
          engineering_assumption: analyze1d.findings.filter((f) => f.provenance === 'engineering_assumption').length,
          ai_recommendation: analyze1d.findings.filter((f) => f.provenance === 'ai_recommendation').length,
        },
        validatedActionsCount: analyze1d.validatedActions.length,
        rejectedActionsCount: analyze1d.rejectedActions.length,
      },
      analyze3Deck: {
        usage: analyze3d.usage,
        summaryPreview: analyze3d.summary.slice(0, 220),
        findingsByProvenance: {
          verified_rule: analyze3d.findings.filter((f) => f.provenance === 'verified_rule').length,
          engineering_assumption: analyze3d.findings.filter((f) => f.provenance === 'engineering_assumption').length,
          ai_recommendation: analyze3d.findings.filter((f) => f.provenance === 'ai_recommendation').length,
        },
        validatedActionsCount: analyze3d.validatedActions.length,
        rejectedActionsCount: analyze3d.rejectedActions.length,
      },
      optimize1Deck: {
        usage: prop.usage,
        beforeScore: baselineEval.score,
        afterScore: prop.afterReport.score,
        changesCount: prop.changes.length,
        resolvedViolationsCount: prop.resolvedViolations.length,
        remainingViolationsCount: prop.remainingViolations.length,
        aiGuidedActionsApplied: prop.aiGuidedActionsApplied,
        aiGuidedActionsRejected: prop.aiGuidedActionsRejected,
        strategySummary: prop.strategySummary,
      },
      nlGenerateDetailed: {
        usage: nlDetailed.usage,
        status: nlDetailed.status,
        parsedSpec: nlDetailed.parsedSpec,
        generatedScore: nlDetailed.candidate!.report.score,
        zoneCount: nlDetailed.candidate!.zones.length,
      },
      nlGenerateUnderspecified: {
        usage: nlUnderspec.usage,
        status: nlUnderspec.status,
        missingFields: nlUnderspec.missingFields,
        questionsCount: nlUnderspec.questions?.length ?? 0,
      },
      compareExplain: {
        usage: compare.usage,
        verdictSummary: compare.verdictSummary,
        keyImprovements: compare.keyImprovements,
        tradeOffs: compare.tradeOffs,
        recommendedNextSteps: compare.recommendedNextSteps,
      },
    },
    sessionCreditSummaryAfterChecks: finalStatus.credits,
  };

  const outPath = path.resolve(process.cwd(), 'datasets/live_inference_verification.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log('[Live Endpoint Verification] ALL 6 ENDPOINTS PASSED! Saved:', outPath);
  console.log(JSON.stringify(report.sessionCreditSummaryAfterChecks, null, 2));
}

main().catch((err) => {
  console.error('[Live Endpoint Verification FAILED]', err);
  process.exit(1);
});
