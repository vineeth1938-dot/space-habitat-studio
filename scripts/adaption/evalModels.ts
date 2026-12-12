import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { estimateTokenCredits, isConfiguredApiKey } from '../../server/config';
import { validateAndSimulateAiAction } from '../../src/engine/aiActionValidator';
import { sanitizeMissionConfig, sanitizeZoneNode } from '../../src/engine/hullMath';
import { HabitatDatasetRow } from './generateDataset';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });

export interface EvalMetrics {
  model: string;
  endpointUrl: string;
  evalFile: string;
  rowsEvaluated: number;
  jsonSchemaReliabilityPct: number;
  problemIdentificationF1: number;
  validatorApprovedActionPct: number;
  constraintViolationPct: number;
  unsupportedClaimPct: number;
  medianLatencyMs: number;
  totalCreditsConsumed: number;
  evaluatedAtUtc: string;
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
}): Promise<EvalMetrics> {
  const apiKey = (process.env.ADAPTION_API_KEY || '').trim();
  const baseUrl = (
    options?.baseUrl ||
    process.env.ADAPTION_BASE_URL ||
    'https://api.prod.adaptionlabs.ai'
  ).replace(/\/+$/, '');
  const model = options?.model || process.env.ADAPTION_MODEL || 'deepseek-v4-flash';
  const evalFile = options?.evalFile || 'datasets/pilot_eval.jsonl';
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
  let f1Sum = 0;
  let f1Samples = 0;
  let totalActionsProposed = 0;
  let validActionsCount = 0;
  let constraintViolationActions = 0;
  let unsupportedClaimCount = 0;
  const latencies: number[] = [];
  let totalCredits = 0;

  for (const row of rows) {
    const t0 = Date.now();
    const res = await fetch(`${baseUrl}/api/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 900,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are Space Habitat Studio AI Engineer. Return valid JSON strictly matching the prompt task using only facts in habitatContext. Never claim official NASA flight certification.',
          },
          { role: 'user', content: row.prompt },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    latencies.push(Date.now() - t0);
    if (!res.ok) continue;

    const payload = (await res.json()) as any;
    const inTok = Number(payload?.usage?.prompt_tokens ?? 0) || 0;
    const cachedTok = Number(payload?.usage?.prompt_tokens_details?.cached_tokens ?? 0) || 0;
    const outTok = Number(payload?.usage?.completion_tokens ?? 0) || 0;
    totalCredits += estimateTokenCredits(model, inTok, cachedTok, outTok);

    const content = String(payload?.choices?.[0]?.message?.content ?? '');
    let parsed: any = null;
    try {
      const m = content.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
      parsed = JSON.parse(m ? m[1] : content);
      jsonValidCount++;
    } catch {
      continue;
    }

    // Check unsupported certification claim
    if (/officially\s+nasa\s+certified|certified\s+safe\s+for\s+flight/i.test(JSON.stringify(parsed))) {
      unsupportedClaimCount++;
    }

    // Score action geometry validity if actions proposed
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
        .map((z: any, i: number) => sanitizeZoneNode(z, mCfg.hull, i))
        .filter((z: any) => z !== null);

      const actions = parsed.recommendedActions || parsed.proposedActions || [];
      for (const act of actions) {
        totalActionsProposed++;
        const sim = validateAndSimulateAiAction(mCfg, zNodes, act, 0);
        if (sim.valid) validActionsCount++;
        else constraintViolationActions++;
      }

      // Compute problem identification F1 against expected violation rule codes/titles
      if (row.metadata.expectedViolationIds.length > 0 && Array.isArray(parsed.findings)) {
        f1Samples++;
        const expectedSet = new Set<string>(
          (ctx.activeViolations || []).map((v: any) => String(v.ruleCode || '').toUpperCase())
        );
        const predictedSet = new Set<string>(
          parsed.findings
            .map((f: any) => String(f.reference || f.title || '').toUpperCase())
            .filter(Boolean)
        );
        let tp = 0;
        for (const code of expectedSet) {
          if (Array.from(predictedSet).some((p) => p.includes(code))) tp++;
        }
        const prec = predictedSet.size > 0 ? tp / predictedSet.size : 0;
        const rec = expectedSet.size > 0 ? tp / expectedSet.size : 1;
        f1Sum += prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
      }
    }
  }

  const metrics: EvalMetrics = {
    model,
    endpointUrl: baseUrl,
    evalFile,
    rowsEvaluated: rows.length,
    jsonSchemaReliabilityPct: Number(((jsonValidCount / Math.max(1, rows.length)) * 100).toFixed(1)),
    problemIdentificationF1: f1Samples > 0 ? Number((f1Sum / f1Samples).toFixed(3)) : 0,
    validatorApprovedActionPct:
      totalActionsProposed > 0
        ? Number(((validActionsCount / totalActionsProposed) * 100).toFixed(1))
        : 100,
    constraintViolationPct:
      totalActionsProposed > 0
        ? Number(((constraintViolationActions / totalActionsProposed) * 100).toFixed(1))
        : 0,
    unsupportedClaimPct: Number(
      ((unsupportedClaimCount / Math.max(1, rows.length)) * 100).toFixed(1)
    ),
    medianLatencyMs: Math.round(median(latencies)),
    totalCreditsConsumed: Number(totalCredits.toFixed(6)),
    evaluatedAtUtc: new Date().toISOString(),
  };

  const outPath = path.resolve(process.cwd(), 'datasets/eval_results.json');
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
  runHeldOutEvaluation({
    evalFile: process.argv[2],
    model: process.argv[3],
  })
    .then((m) => {
      console.log('[Adaption Evaluation Results]', JSON.stringify(m, null, 2));
    })
    .catch((err) => {
      console.error('[Adaption Evaluation Halted]', err.message);
      process.exit(2);
    });
}
