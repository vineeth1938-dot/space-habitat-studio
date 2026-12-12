#!/usr/bin/env node
/**
 * Adaption AI Pipeline CLI (OpenAPI v0.1.40 compliant)
 * Uses official Adaption REST API (`https://api.prod.adaptionlabs.ai`):
 *   - status
 *   - account-check   (0-credit read-only + estimate check for credits, models & free-tier capabilities)
 *   - upload <path/to/file.jsonl> [--raw] [--name <custom_name>]
 *   - dataset-status <dataset_id>
 *   - dataset-eval <dataset_id>
 *   - estimate-adapt <dataset_id> [--max-rows <N>]
 *   - adapt <dataset_id> [--max-rows <N>]
 *   - index <dataset_id> [--columns col1,col2]
 *   - index-status <dataset_id>
 *   - create-stack <name> [--model gemma-4-31b-it]
 *   - list-stacks
 *   - recommend-hyperparams <dataset_id> [--model <model_id>]
 *   - estimate-invent [rows]
 *   - invent [rows]
 *   - train <dataset_id> [--model Qwen/Qwen3.5-4B] [--max-iterations 2] [--raw]
 *   - train-status <experiment_id>
 *   - download <experiment_id> <out.tgz>
 */

import crypto from 'node:crypto';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
dotenv.config({ path: path.join(ROOT_DIR, '.env'), quiet: true });

const API_KEY = (process.env.ADAPTION_API_KEY || '').trim();
const BASE_URL = (process.env.ADAPTION_BASE_URL || 'https://api.prod.adaptionlabs.ai').replace(/\/+$/, '');
const USAGE_LOG_PATH = path.join(ROOT_DIR, 'datasets', 'adaption_usage_log.json');

function requireApiKey() {
  if (!API_KEY || API_KEY.includes('replace_with') || API_KEY.length < 12) {
    console.error(
      'ERROR: ADAPTION_API_KEY is missing or still a placeholder in .env.\n' +
        'Sign up via StarForge 2026 referral link: https://adaptionlabs.ai/app\n' +
        'Then generate an API key at: https://adaptionlabs.ai/app/settings?tab=api_keys and set ADAPTION_API_KEY in .env.'
    );
    process.exit(2);
  }
}

function appendUsageLog(entry) {
  fs.mkdirSync(path.dirname(USAGE_LOG_PATH), { recursive: true });
  let existing = [];
  if (fs.existsSync(USAGE_LOG_PATH)) {
    try {
      existing = JSON.parse(fs.readFileSync(USAGE_LOG_PATH, 'utf8'));
    } catch {
      existing = [];
    }
  }
  existing.push({
    timestampUtc: new Date().toISOString(),
    ...entry,
  });
  fs.writeFileSync(USAGE_LOG_PATH, JSON.stringify(existing, null, 2));
}

async function apiJson(method, apiPath, body) {
  requireApiKey();
  const res = await fetch(`${BASE_URL}${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${method} ${apiPath}: ${JSON.stringify(json)}`);
  }
  return json;
}

async function tryApiJson(method, apiPath, body) {
  try {
    const data = await apiJson(method, apiPath, body);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function getFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= argv.length) return undefined;
  return argv[idx + 1];
}

function getFirstPositionalArg(argv, startIdx = 1) {
  for (let i = startIdx; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      if (!['--raw', '--estimate'].includes(a)) i++;
      continue;
    }
    return a;
  }
  return undefined;
}

const args = process.argv.slice(2);
const cmd = args[0] || 'status';

async function main() {
  if (cmd === 'status') {
    const models = await apiJson('GET', '/api/v1/models?type=hosted');
    const datasets = await apiJson('GET', '/api/v1/datasets');
    const runs = await apiJson('GET', '/api/v1/autoscientist');
    console.log('Hosted models:', (models.data || []).map((m) => m.id));
    console.log('Datasets count:', Array.isArray(datasets) ? datasets.length : (datasets.data?.length ?? datasets));
    console.log('AutoScientist runs:', JSON.stringify(runs, null, 2));
    appendUsageLog({ action: 'status', baseUrl: BASE_URL });
    return;
  }

  if (cmd === 'account-check') {
    requireApiKey();
    const [hostedModels, trainingModels, datasets, runs, creditProbe] = await Promise.all([
      tryApiJson('GET', '/api/v1/models?type=hosted'),
      tryApiJson('GET', '/api/v1/autoscientist/models'),
      tryApiJson('GET', '/api/v1/datasets'),
      tryApiJson('GET', '/api/v1/autoscientist'),
      tryApiJson('POST', '/api/v1/datasets/invent', {
        estimate: true,
        rows: 100,
        name: 'credit-balance-probe',
        training_type: 'instruction_dataset',
        dataset_prompt: 'Space habitat engineering Q&A probe',
      }),
    ]);

    const probeData = creditProbe.ok ? creditProbe.data : null;
    const hostedList = hostedModels.ok
      ? (hostedModels.data?.data || []).map((m) => m.id || m.name).filter(Boolean)
      : [];
    const trainList = trainingModels.ok
      ? trainingModels.data?.models || trainingModels.data?.data || trainingModels.data
      : null;

    const summary = {
      checkedAtUtc: new Date().toISOString(),
      baseUrl: BASE_URL,
      authenticated: hostedModels.ok,
      hostedModels: {
        ok: hostedModels.ok,
        models: hostedList,
        ...(hostedModels.ok ? {} : { error: hostedModels.error }),
      },
      trainingModels: {
        ok: trainingModels.ok,
        models: trainList,
        ...(trainingModels.ok ? {} : { error: trainingModels.error }),
      },
      datasets: {
        ok: datasets.ok,
        count: datasets.ok
          ? Array.isArray(datasets.data)
            ? datasets.data.length
            : (datasets.data?.data?.length ?? 0)
          : 0,
        items: datasets.ok ? datasets.data : undefined,
        ...(datasets.ok ? {} : { error: datasets.error }),
      },
      autoScientistRuns: {
        ok: runs.ok,
        data: runs.ok ? runs.data : undefined,
        ...(runs.ok ? {} : { error: runs.error }),
      },
      creditEstimateProbe: {
        ok: creditProbe.ok,
        available_credits: probeData?.available_credits ?? null,
        estimated_credits_for_100_invent_rows: probeData?.estimated_credits ?? null,
        sufficient_credits: probeData?.sufficient_credits ?? null,
        rawProbe: probeData,
        ...(creditProbe.ok ? {} : { error: creditProbe.error }),
      },
    };

    const outPath = path.join(ROOT_DIR, 'datasets', 'adaption_account_check.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    appendUsageLog({
      action: 'account-check',
      baseUrl: BASE_URL,
      authenticated: summary.authenticated,
      available_credits: summary.creditEstimateProbe.available_credits,
    });
    return;
  }

  if (cmd === 'upload') {
    const isRaw = args.includes('--raw');
    const customName = getFlagValue(args, '--name');
    const fileArg = getFirstPositionalArg(args, 1) || 'datasets/sft_train.jsonl';
    const fullPath = path.resolve(ROOT_DIR, fileArg);
    if (!fs.existsSync(fullPath)) throw new Error(`File not found: ${fullPath}`);

    const baseName = path.basename(fullPath, path.extname(fullPath));
    const name = customName || (isRaw ? `${baseName}-raw` : `${baseName}-adapt`);
    const fileFormat = path.extname(fullPath).replace(/^\./, '') || 'jsonl';
    const bytes = fs.readFileSync(fullPath);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

    console.log(`[1/4] Creating dataset '${name}' (mode=${isRaw ? 'raw' : 'adapt'}, ${bytes.length} bytes)...`);
    const init = await apiJson('POST', '/api/v1/datasets', {
      source: {
        name,
        file_format: fileFormat,
        processing_mode: isRaw ? 'raw' : 'adapt',
        ...(isRaw ? { column_mapping: { prompt: 'prompt', completion: 'completion' } } : {}),
      },
    });
    const datasetId = init.dataset_id || init.id;
    const uploadUrl = init.upload_instructions?.url || init.upload_url || init.presigned_url || init.url;
    if (!datasetId || !uploadUrl) {
      throw new Error(`Unexpected POST /api/v1/datasets response: ${JSON.stringify(init)}`);
    }

    console.log(`[2/4] Uploading ${bytes.length} bytes to presigned URL for dataset ${datasetId}...`);
    const putRes = await fetch(uploadUrl, {
      method: init.upload_instructions?.method || 'PUT',
      body: bytes,
    });
    if (!putRes.ok) {
      const errTxt = await putRes.text().catch(() => '');
      throw new Error(`Presigned PUT failed with HTTP ${putRes.status}: ${errTxt.slice(0, 200)}`);
    }

    console.log('[3/4] Completing upload registration...');
    const done = await apiJson('POST', `/api/v1/datasets/${datasetId}/upload/complete`, {
      file_size_bytes: bytes.length,
      sha256,
    });

    console.log('[4/4] Polling dataset processing status (up to 45s)...');
    let finalStatus = done;
    for (let attempt = 0; attempt < 15; attempt++) {
      const st = await apiJson('GET', `/api/v1/datasets/${datasetId}/status`);
      finalStatus = st;
      const s = String(st?.status || '').toLowerCase();
      if (s && !['processing', 'uploading', 'pending', 'queued'].includes(s)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }

    const detail = await tryApiJson('GET', `/api/v1/datasets/${datasetId}`);
    const out = { dataset_id: datasetId, name, mode: isRaw ? 'raw' : 'adapt', completeResponse: done, statusResponse: finalStatus, detail: detail.ok ? detail.data : undefined };
    console.log('Upload completed:', JSON.stringify(out, null, 2));
    appendUsageLog({ action: 'upload', file: fileArg, datasetId, mode: isRaw ? 'raw' : 'adapt', bytes: bytes.length, status: finalStatus?.status });
    return;
  }

  if (cmd === 'estimate-adapt' || cmd === 'adapt') {
    const datasetId = getFirstPositionalArg(args, 1);
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs estimate-adapt <dataset_id> [--max-rows N]');
    const estimate = cmd === 'estimate-adapt';
    const maxRowsRaw = getFlagValue(args, '--max-rows');
    const maxRows = maxRowsRaw ? Number(maxRowsRaw) : undefined;
    const res = await apiJson('POST', `/api/v1/datasets/${datasetId}/adapt`, {
      estimate,
      training_type: 'instruction_dataset',
      column_mapping: {
        prompt: 'prompt',
        completion: 'completion',
      },
      ...(Number.isFinite(maxRows) ? { job_specification: { max_rows: maxRows } } : {}),
      brand_controls: {
        blueprint:
          'NASA-STD-3001 Vol 2 & HIDH space habitat habitability engineering assistant. Preserve exact geometry coordinates, decibel math, clearance thresholds, and never fabricate official flight certification.',
      },
    });
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: cmd, datasetId, maxRows: maxRows ?? null, response: res });
    return;
  }

  if (cmd === 'dataset-status') {
    const datasetId = getFirstPositionalArg(args, 1);
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs dataset-status <dataset_id>');
    const [st, det] = await Promise.all([
      apiJson('GET', `/api/v1/datasets/${datasetId}/status`),
      tryApiJson('GET', `/api/v1/datasets/${datasetId}`),
    ]);
    console.log(JSON.stringify({ status: st, detail: det.ok ? det.data : undefined }, null, 2));
    return;
  }

  if (cmd === 'dataset-eval') {
    const datasetId = getFirstPositionalArg(args, 1);
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs dataset-eval <dataset_id>');
    const res = await apiJson('GET', `/api/v1/datasets/${datasetId}/evaluation`);
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: 'dataset-eval', datasetId, response: res });
    return;
  }

  if (cmd === 'index') {
    const datasetId = getFirstPositionalArg(args, 1);
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs index <dataset_id> [--columns a,b]');
    const colsRaw = getFlagValue(args, '--columns');
    const textColumns = colsRaw
      ? colsRaw.split(',').map((s) => s.trim()).filter(Boolean)
      : ['prompt', 'completion'];
    const res = await apiJson('POST', `/api/v1/datasets/${datasetId}/retrieval-index`, {
      text_columns: textColumns,
    });
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: 'retrieval-index', datasetId, textColumns, response: res });
    return;
  }

  if (cmd === 'index-status') {
    const datasetId = getFirstPositionalArg(args, 1);
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs index-status <dataset_id>');
    const res = await apiJson('GET', `/api/v1/datasets/${datasetId}/retrieval-index`);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'create-stack') {
    const stackName = getFirstPositionalArg(args, 1) || 'space-habitat-engineer';
    const model = getFlagValue(args, '--model') || 'gemma-4-31b-it';
    const res = await apiJson('POST', '/api/v1/stacks', {
      name: stackName,
      model,
      tools: [],
      agentic_memory: false,
      self_improvement: false,
      status: 'active',
    });
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: 'create-stack', stackName, model, response: res });
    return;
  }

  if (cmd === 'list-stacks') {
    const res = await apiJson('GET', '/api/v1/stacks');
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'recommend-hyperparams') {
    const datasetId = getFirstPositionalArg(args, 1);
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs recommend-hyperparams <dataset_id> [--model <model_id>]');
    const model = getFlagValue(args, '--model');
    const res = await apiJson('POST', '/api/v1/autoscientist/recommend-hyperparams', {
      dataset_id: datasetId,
      ...(model ? { model } : {}),
    });
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: 'recommend-hyperparams', datasetId, requestedModel: model ?? 'auto', resolvedModel: res?.model, response: res });
    return;
  }

  if (cmd === 'estimate-invent' || cmd === 'invent') {
    const rows = Number(getFirstPositionalArg(args, 1) || 200);
    const estimate = cmd === 'estimate-invent';
    const res = await apiJson('POST', '/api/v1/datasets/invent', {
      estimate,
      name: `space-habitat-nasa3001-synth-${rows}`,
      training_type: 'instruction_dataset',
      rows,
      dataset_prompt:
        'Generate structured engineering Q&A and layout diagnostic instruction pairs for crewed orbital, lunar, and Martian space habitats grounded in NASA-STD-3001 Vol 2 (NHV volume per crew, <=50 dBA sleep acoustics, >=3.0m hygiene-to-galley isolation, >=1.0m unobstructed emergency egress corridors, IMV CO2 airflow, circadian lighting >=108 lux, and TransHab water-wall radiation shielding).',
    });
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: cmd, rows, response: res });
    return;
  }

  if (cmd === 'train') {
    const datasetId = getFirstPositionalArg(args, 1);
    if (!datasetId) {
      throw new Error(
        'Usage: adaptionPipeline.mjs train <dataset_id> [--model Qwen/Qwen3.5-4B] [--max-iterations 1] [--raw] [--prompt-col col] [--completion-col col] [--idempotency-key key]'
      );
    }
    const isRaw = args.includes('--raw');
    const model = getFlagValue(args, '--model');
    const maxIterRaw = getFlagValue(args, '--max-iterations');
    const maxIterations = maxIterRaw ? Number(maxIterRaw) : 1;
    const promptCol = getFlagValue(args, '--prompt-col');
    const completionCol = getFlagValue(args, '--completion-col');
    const idempotencyKey = getFlagValue(args, '--idempotency-key');
    const columnMapping =
      promptCol && completionCol
        ? { prompt: promptCol, completion: completionCol }
        : undefined;

    const res = await apiJson('POST', '/api/v1/autoscientist', {
      dataset_id: datasetId,
      ...(model ? { model } : {}),
      training_method: 'instruction',
      ...(isRaw ? { data_format: 'instruction' } : {}),
      ...(columnMapping ? { column_mapping: columnMapping } : {}),
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      augmentation_domain_rows: 0,
      augmentation_general_rows: 0,
      max_iterations: maxIterations,
      target_win_rate: 0.75,
      hyperparams: {
        training_type: 'lora',
        n_epochs: 1,
        batch_size: 'max',
        learning_rate: 0.00005,
        lora_r: 16,
        lora_alpha: 32,
        lora_dropout: 0,
        lora_trainable_modules: 'all-linear',
        lr_scheduler_type: 'cosine',
        min_lr_ratio: 0.1,
        scheduler_num_cycles: 0.5,
        warmup_ratio: 0.03,
        max_grad_norm: 1,
        weight_decay: 0,
        train_on_inputs: false,
      },
    });
    console.log('AutoScientist training started:', JSON.stringify(res, null, 2));
    appendUsageLog({
      action: 'autoscientist-create',
      datasetId,
      model: res?.model || model || 'auto',
      maxIterations,
      raw: isRaw,
      response: res,
    });
    return;
  }

  if (cmd === 'train-status') {
    const expId = args[1];
    if (!expId) throw new Error('Usage: adaptionPipeline.mjs train-status <experiment_id>');
    const res = await apiJson('GET', `/api/v1/autoscientist/${expId}`);
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: 'train-status', expId, status: res.status, best_win_rate: res.best_win_rate });
    return;
  }

  if (cmd === 'train-cancel') {
    const expId = args[1];
    if (!expId) throw new Error('Usage: adaptionPipeline.mjs train-cancel <experiment_id>');
    const res = await apiJson('POST', `/api/v1/autoscientist/${expId}/cancel`, {});
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: 'train-cancel', expId, status: res.status, response: res });
    return;
  }

  if (cmd === 'download') {
    const expId = args[1];
    const outFile = args[2] || 'datasets/checkpoints/best-checkpoint.tgz';
    if (!expId) throw new Error('Usage: adaptionPipeline.mjs download <experiment_id> <out.tgz>');
    requireApiKey();
    const outPath = path.resolve(ROOT_DIR, outFile);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const res = await fetch(`${BASE_URL}/api/v1/autoscientist/${expId}/download`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    if (!res.ok) throw new Error(`Download failed HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(outPath, buf);
    console.log(`Downloaded ${buf.length} bytes to ${outPath}`);
    appendUsageLog({ action: 'download-checkpoint', expId, outFile, bytes: buf.length });
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error('[Adaption Pipeline Error]', err.message);
  process.exit(1);
});
