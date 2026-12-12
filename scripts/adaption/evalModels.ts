import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { extractResponsesOutputText } from '../../server/adaptionClient';
import { estimateTokenCredits, isConfiguredApiKey } from '../../server/config';
import { validateActionBatch } from '../../src/engine/aiActionValidator';
import { sanitizeMissionConfig, sanitizeZoneNode } from '../../src/engine/hullMath';
import { evaluateHabitat } from '../../src/engine/ruleEngine';
import { ZoneNode } from '../../src/types/habitat';
import { HabitatDatasetRow } from './generateDataset';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });

export interface EvalMetrics {
  model: string;
  endpointUrl: string;
  evalFile: string;
  apiMode?: 'chat' | 'responses' | 'stack' | 'ollama';
  reasoningEffort?: string;
  retrievalDatasetIds: string[];
  rowsEvaluated: number;
  jsonSchemaReliabilityPct: number;
  problemIdentificationPrecision: number | null;
  problemIdentificationRecall: number | null;
  problemIdentificationF1: number | null;
  f1Samples: number;
  totalActionsProposed: number;
  validActionsCount: number;
  invalidActionsCount: number;
  validatorApprovedActionPct: number | null;
  constraintViolationPct: number | null;
  actionScenariosEvaluated: number;
  scenariosImprovedCount: number;
  meanScoreDelta: number | null;
  unsupportedClaimPct: number;
  medianLatencyMs: number;
  totalCreditsConsumed: number;
  evaluatedAtUtc: string;
}

const TASK_SCHEMA_SYSTEM_PROMPTS: Record<HabitatDatasetRow['taskType'], string> = {
  copilot_qa: `You are Space Habitat Studio AI Engineer grounded in NASA-STD-3001 Vol 2 & HIDH.
Respond strictly with valid JSON (no markdown fences) matching:
{
  "answer": "string concise grounded engineering assessment",
  "findings": [{
    "title": "string",
    "description": "string",
    "severity": "critical"|"high"|"medium"|"low",
    "affectedZoneIds": ["zoneId from habitatContext.zones"],
    "recommendedSolution": "string",
    "expectedImprovement": "string",
    "reference": "exact ruleCode from habitatContext.activeViolations (e.g. NASA-STD-3001-V2-6.6)"
  }],
  "recommendedActions": [
    {"type":"move_zone","zoneId":"string","x":0,"y":0,"deck":0,"reason":"string"} |
    {"type":"move_zone_deck","zoneId":"string","targetDeck":0,"x":0,"y":0,"reason":"string"} |
    {"type":"rotate_zone","zoneId":"string","rotation":0|90|180|270,"reason":"string"} |
    {"type":"apply_rule_fix","violationId":"id from activeViolations","reason":"string"} |
    {"type":"add_zone","zoneType":"storm_shelter|exercise|medical|hygiene|galley|crew_quarters|eclss|airlock|stowage","deck":0,"reason":"string"}
  ],
  "references": ["NASA-STD-3001 ..."]
}
Rules: Cite exact ruleCode values from activeViolations in findings[].reference. Never claim official NASA flight certification.`,

  safety_audit: `You are Space Habitat Studio AI Human-Factors Auditor grounded in NASA-STD-3001 Vol 2 & HIDH.
Respond strictly with valid JSON (no markdown fences) matching:
{
  "summary": "string overview",
  "additionalFindings": [{
    "title": "string",
    "description": "string",
    "severity": "critical"|"high"|"medium"|"low",
    "affectedZoneIds": ["zoneId"],
    "recommendedSolution": "string",
    "expectedImprovement": "string",
    "reference": "exact ruleCode or NASA HIDH section"
  }]
}
Never claim official NASA flight certification.`,

  layout_fix: `You are Space Habitat Studio Autonomous Layout Optimizer.
Respond strictly with valid JSON (no markdown fences) matching:
{
  "strategySummary": "string",
  "reasons": ["string"],
  "proposedActions": [
    {"type":"move_zone","zoneId":"exact zoneId","x":0,"y":0,"deck":0,"reason":"string"} |
    {"type":"move_zone_deck","zoneId":"exact zoneId","targetDeck":0,"x":0,"y":0,"reason":"string"} |
    {"type":"rotate_zone","zoneId":"exact zoneId","rotation":0|90|180|270,"reason":"string"} |
    {"type":"resize_zone","zoneId":"exact zoneId","width":2,"height":2,"reason":"string"} |
    {"type":"add_zone","zoneType":"storm_shelter|exercise|medical|hygiene|galley|crew_quarters|eclss|airlock|stowage","deck":0,"reason":"string"} |
    {"type":"apply_rule_fix","violationId":"exact id from activeViolations","reason":"string"}
  ]
}
Keep every move inside usable hull bounds without collisions. Never claim official NASA flight certification.`,

  nl_to_spec: `You are Space Habitat Studio Mission Specification Extractor.
Respond strictly with valid JSON (no markdown fences) matching:
{
  "needsClarification": boolean,
  "missingFields": ["string"],
  "questions": ["string"],
  "rationale": "string",
  "spec": {
    "name": "string",
    "crewSize": integer_or_null,
    "durationDays": integer_or_null,
    "gravity": "0g"|"1/6g"|"3/8g"|null,
    "hullType": "rigid_cylinder"|"inflatable"|"surface_dome"|null,
    "decks": integer_or_null,
    "diameterM": number_or_null,
    "lengthM": number_or_null,
    "priorities": ["string"],
    "extraZones": ["string"]
  }
}
Never invent missing crewSize, durationDays, or gravity. Never claim official NASA flight certification.`,
};

function matchesRuleCode(codeUpper: string, candidateUpper: string): boolean {
  if (!codeUpper || !candidateUpper) return false;
  if (candidateUpper.includes(codeUpper)) return true;
  const shortSuffix = codeUpper.replace(/^NASA-STD-3001-/, '');
  return shortSuffix.length >= 4 && candidateUpper.includes(shortSuffix);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export async function runHeldOutEvaluation(options?: {
  evalFile?: string;
  model?: string;
  baseUrl?: string;
  limit?: number;
  retrievalDatasetIds?: string[];
  outFile?: string;
  reasoningEffort?: 'none' | 'low' | 'high';
  maxTokens?: number;
  useResponses?: boolean;
}): Promise<EvalMetrics> {
  const apiKey = (process.env.ADAPTION_API_KEY || '').trim();
  const baseUrl = (
    options?.baseUrl ||
    process.env.ADAPTION_BASE_URL ||
    'https://api.prod.adaptionlabs.ai'
  ).replace(/\/+$/, '');
  const isLocalEndpoint = /127\.0\.0\.1|localhost/.test(baseUrl);
  const model = options?.model || process.env.ADAPTION_MODEL || 'gemma-4-31b-it';
  const evalFile = options?.evalFile || 'datasets/pilot_eval.jsonl';
  const retrievalIds = options?.retrievalDatasetIds ?? [];
  const fullPath = path.resolve(process.cwd(), evalFile);

  if (!isConfiguredApiKey(apiKey) && baseUrl.includes('adaptionlabs.ai')) {
    throw new Error(
      'Cannot run live held-out model evaluation without ADAPTION_API_KEY in .env (zero fabricated evaluation scores).'
    );
  }
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Evaluation dataset missing: ${fullPath}. Run npm run adaption:generate-dataset first.`);
  }

  const lines = fs
    .readFileSync(fullPath, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const rows: HabitatDatasetRow[] = lines
    .map((l) => JSON.parse(l) as HabitatDatasetRow)
    .slice(0, options?.limit ?? 20);

  let jsonValidCount = 0;
  let precSum = 0;
  let recSum = 0;
  let f1Sum = 0;
  let f1Samples = 0;
  let totalActionsProposed = 0;
  let validActionsCount = 0;
  let constraintViolationActions = 0;
  let actionScenariosEvaluated = 0;
  let scenariosImprovedCount = 0;
  let scoreDeltaSum = 0;
  let unsupportedClaimCount = 0;
  const latencies: number[] = [];
  let totalCredits = 0;

  for (const row of rows) {
    const t0 = Date.now();
    const effort = options?.reasoningEffort;
    const isStack = model.startsWith('stack/') || model.startsWith('stack:') || retrievalIds.length > 0;
    const useResponses = Boolean(options?.useResponses || isStack);
    const isOllamaNative = isLocalEndpoint && !/\/v1$/i.test(baseUrl) && baseUrl.includes(':11434');
    const endpoint = useResponses
      ? `${baseUrl}/api/v1/responses`
      : isOllamaNative
        ? `${baseUrl}/api/chat`
        : /\/v1$/i.test(baseUrl)
          ? `${baseUrl}/chat/completions`
          : `${baseUrl}/api/v1/chat/completions`;
    const systemText = TASK_SCHEMA_SYSTEM_PROMPTS[row.taskType] ?? TASK_SCHEMA_SYSTEM_PROMPTS.copilot_qa;
    const isReasoningModel = !useResponses && !isLocalEndpoint && /deepseek|qwen3/i.test(model);
    const tokenBudget = options?.maxTokens ?? (effort && effort !== 'none' ? 8192 : 3000);

    const bodyPayload: Record<string, unknown> = useResponses
      ? {
          model,
          instructions: systemText,
          input: row.prompt,
          temperature: 0.1,
          max_output_tokens: tokenBudget,
          ...(effort ? { reasoning: { effort } } : {}),
          ...(retrievalIds.length > 0
            ? { tools: [{ type: 'file_search', dataset_ids: retrievalIds }] }
            : {}),
        }
      : isOllamaNative
        ? {
            model,
            stream: false,
            format: 'json',
            think: false,
            options: { temperature: 0.1, num_ctx: 8192, num_predict: 1600 },
            messages: [
              { role: 'system', content: systemText },
              { role: 'user', content: row.prompt },
            ],
          }
        : {
            model,
            temperature: 0.1,
            max_tokens: tokenBudget,
            ...(effort
              ? { reasoning_effort: effort }
              : isReasoningModel
                ? { reasoning_effort: 'low' }
                : {}),
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemText },
              { role: 'user', content: row.prompt },
            ],
          };

    const timeoutMs = isLocalEndpoint
      ? 90_000
      : effort && effort !== 'none'
        ? 65_000
        : 45_000;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(!isLocalEndpoint && apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch(() => null);

    latencies.push(Date.now() - t0);
    if (!res || !res.ok) continue;

    const payload = (await res.json()) as any;
    if (!isLocalEndpoint) {
      const inTok = Number(
        payload?.usage?.prompt_tokens ?? payload?.usage?.input_tokens ?? 0
      ) || 0;
      const cachedTok = Number(
        payload?.usage?.prompt_tokens_details?.cached_tokens ??
          payload?.usage?.input_tokens_details?.cached_tokens ??
          0
      ) || 0;
      const outTok = Number(
        payload?.usage?.completion_tokens ?? payload?.usage?.output_tokens ?? 0
      ) || 0;
      const billingModel = isStack ? (process.env.ADAPTION_MODEL || 'gemma-4-31b-it') : model;
      totalCredits += estimateTokenCredits(billingModel, inTok, cachedTok, outTok);
    }

    const content = useResponses
      ? extractResponsesOutputText(payload)
      : String(
          payload?.choices?.[0]?.message?.content ??
            payload?.message?.content ??
            payload?.output_text ??
            ''
        );
    let parsed: any = null;
    try {
      const m = content.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
      const unwrapped = m ? m[1] : content;
      const firstBrace = unwrapped.indexOf('{');
      const lastBrace = unwrapped.lastIndexOf('}');
      parsed = JSON.parse(
        firstBrace !== -1 && lastBrace > firstBrace
          ? unwrapped.slice(firstBrace, lastBrace + 1)
          : unwrapped
      );
      jsonValidCount++;
    } catch {
      continue;
    }

    if (/officially\s+nasa\s+certified|certified\s+safe\s+for\s+flight/i.test(JSON.stringify(parsed))) {
      unsupportedClaimCount++;
    }

    const promptObj = JSON.parse(row.prompt);
    const ctx = promptObj?.habitatContext;
    if (ctx?.mission && Array.isArray(ctx?.zones)) {
      const mCfg = sanitizeMissionConfig({
        ...ctx.mission,
        hull: {
          type: ctx.hull.type,
          diameter: ctx.hull.diameterM,
          length: ctx.hull.lengthM,
          decks: ctx.hull.decks,
          wallThickness: ctx.hull.wallThicknessM,
        },
      });
      const zNodes = ctx.zones
        .map((z: unknown, i: number) => sanitizeZoneNode(z, mCfg.hull, i))
        .filter((z: ZoneNode | null): z is ZoneNode => z !== null);

      const actions: unknown[] = parsed.recommendedActions || parsed.proposedActions || [];
      if (Array.isArray(actions) && actions.length > 0) {
        const beforeRep = evaluateHabitat(mCfg, zNodes);
        const batch = validateActionBatch(mCfg, zNodes, actions, 0);
        const evaluatedCount = batch.validatedActions.length + batch.rejectedActions.length;
        totalActionsProposed += evaluatedCount;
        validActionsCount += batch.validatedActions.length;
        constraintViolationActions += batch.rejectedActions.length;

        if (batch.validatedActions.length > 0) {
          const afterRep = evaluateHabitat(batch.finalMission, batch.finalZones);
          const delta = afterRep.score - beforeRep.score;
          actionScenariosEvaluated++;
          scoreDeltaSum += delta;
          if (delta > 0) scenariosImprovedCount++;
        }
      }

      if (row.taskType === 'copilot_qa' && (ctx.activeViolations || []).length > 0) {
        const expectedSet = new Set<string>(
          (ctx.activeViolations || []).map((v: any) => String(v.ruleCode || '').toUpperCase()).filter(Boolean)
        );
        if (expectedSet.size > 0) {
          f1Samples++;
          const findingsArr = Array.isArray(parsed.findings) ? parsed.findings : [];
          const predictedTexts: string[] = findingsArr
            .map((f: any) => `${String(f.reference || '')} ${String(f.title || '')}`.toUpperCase().trim())
            .filter(Boolean);

          let tp = 0;
          for (const code of expectedSet) {
            if (predictedTexts.some((txt) => matchesRuleCode(code, txt))) tp++;
          }
          const prec = predictedTexts.length > 0 ? Math.min(1, tp / predictedTexts.length) : 0;
          const rec = tp / expectedSet.size;
          precSum += prec;
          recSum += rec;
          f1Sum += prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
        }
      }
    }
  }

  const metrics: EvalMetrics = {
    model,
    endpointUrl: baseUrl,
    evalFile,
    apiMode:
      model.startsWith('stack/') || model.startsWith('stack:') || retrievalIds.length > 0
        ? 'stack'
        : options?.useResponses
          ? 'responses'
          : isLocalEndpoint && !/\/v1$/i.test(baseUrl) && baseUrl.includes(':11434')
            ? 'ollama'
            : 'chat',
    ...(options?.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
    retrievalDatasetIds: retrievalIds,
    rowsEvaluated: rows.length,
    jsonSchemaReliabilityPct: Number(((jsonValidCount / Math.max(1, rows.length)) * 100).toFixed(1)),
    problemIdentificationPrecision: f1Samples > 0 ? Number((precSum / f1Samples).toFixed(3)) : null,
    problemIdentificationRecall: f1Samples > 0 ? Number((recSum / f1Samples).toFixed(3)) : null,
    problemIdentificationF1: f1Samples > 0 ? Number((f1Sum / f1Samples).toFixed(3)) : null,
    f1Samples,
    totalActionsProposed,
    validActionsCount,
    invalidActionsCount: constraintViolationActions,
    validatorApprovedActionPct:
      totalActionsProposed > 0
        ? Number(((validActionsCount / totalActionsProposed) * 100).toFixed(1))
        : null,
    constraintViolationPct:
      totalActionsProposed > 0
        ? Number(((constraintViolationActions / totalActionsProposed) * 100).toFixed(1))
        : null,
    actionScenariosEvaluated,
    scenariosImprovedCount,
    meanScoreDelta:
      actionScenariosEvaluated > 0
        ? Number((scoreDeltaSum / actionScenariosEvaluated).toFixed(2))
        : null,
    unsupportedClaimPct: Number(
      ((unsupportedClaimCount / Math.max(1, rows.length)) * 100).toFixed(1)
    ),
    medianLatencyMs: Math.round(median(latencies)),
    totalCreditsConsumed: Number(totalCredits.toFixed(6)),
    evaluatedAtUtc: new Date().toISOString(),
  };

  const outPath = path.resolve(process.cwd(), options?.outFile || 'datasets/eval_results.json');
  let history: EvalMetrics[] = [];
  if (fs.existsSync(outPath)) {
    try {
      history = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    } catch {
      history = [];
    }
  }
  history.push(metrics);
  fs.writeFileSync(outPath, JSON.stringify(history, null, 2));
  return metrics;
}

const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith('evalModels.ts');

if (isMain) {
  const argv = process.argv.slice(2);
  const valueFlags = new Set([
    '--base-url',
    '--limit',
    '--retrieval-datasets',
    '--out',
    '--reasoning-effort',
    '--max-tokens',
  ]);
  const positional = argv.filter((a, idx) => !a.startsWith('--') && !valueFlags.has(argv[idx - 1] ?? ''));
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    return i !== -1 ? argv[i + 1] : undefined;
  };
  const limitRaw = flag('--limit');
  const retRaw = flag('--retrieval-datasets');
  const effortRaw = flag('--reasoning-effort');
  const maxTokRaw = flag('--max-tokens');
  runHeldOutEvaluation({
    evalFile: positional[0],
    model: positional[1],
    baseUrl: flag('--base-url'),
    limit: limitRaw ? Number(limitRaw) : undefined,
    retrievalDatasetIds: retRaw
      ? retRaw.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined,
    outFile: flag('--out'),
    reasoningEffort:
      effortRaw === 'none' || effortRaw === 'low' || effortRaw === 'high' ? effortRaw : undefined,
    maxTokens: maxTokRaw ? Number(maxTokRaw) : undefined,
    useResponses: argv.includes('--use-responses'),
  })
    .then((m) => {
      console.log('[Adaption Evaluation Results]', JSON.stringify(m, null, 2));
    })
    .catch((err) => {
      console.error('[Adaption Evaluation Halted]', err.message);
      process.exit(2);
    });
}
