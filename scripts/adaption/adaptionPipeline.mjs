#!/usr/bin/env node
/**
 * Adaption AI Pipeline CLI (OpenAPI v0.1.40 compliant)
 * Uses official Adaption REST API (`https://api.prod.adaptionlabs.ai`):
 *   - status
 *   - upload <path/to/file.jsonl> [--raw]
 *   - estimate-adapt <dataset_id>
 *   - adapt <dataset_id>
 *   - index <dataset_id>
 *   - estimate-invent [rows]
 *   - invent [rows]
 *   - train <dataset_id> [--model Qwen/Qwen3.5-4B] [--max-iterations 2]
 *   - train-status <experiment_id>
 *   - download <experiment_id> <out.tgz>
 */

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
        'Create an Adaption account: https://adaptionlabs.ai/app\n' +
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

  if (cmd === 'upload') {
    const fileArg = args[1] || 'datasets/sft_train.jsonl';
    const fullPath = path.resolve(ROOT_DIR, fileArg);
    if (!fs.existsSync(fullPath)) throw new Error(`File not found: ${fullPath}`);

    const name = path.basename(fullPath, path.extname(fullPath));
    const fileFormat = path.extname(fullPath).replace(/^\./, '') || 'jsonl';
    const bytes = fs.readFileSync(fullPath);

    console.log(`[1/3] Initiating upload for ${name}.${fileFormat} (${bytes.length} bytes)...`);
    const init = await apiJson('POST', '/api/v1/datasets/upload/initiate', {
      name,
      file_format: fileFormat,
    });
    const uploadUrl = init.upload_url || init.presigned_url || init.url;
    const s3Key = init.s3_key || init.key;
    if (!uploadUrl || !s3Key) {
      throw new Error(`Unexpected upload/initiate response: ${JSON.stringify(init)}`);
    }

    console.log('[2/3] Uploading payload bytes to S3 presigned URL...');
    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/jsonl' },
      body: bytes,
    });
    if (!putRes.ok) {
      throw new Error(`Presigned PUT failed with HTTP ${putRes.status}`);
    }

    console.log('[3/3] Completing upload registration...');
    const done = await apiJson('POST', '/api/v1/datasets/upload/complete', {
      s3_key: s3Key,
      name,
      file_format: fileFormat,
      file_size_bytes: bytes.length,
    });
    console.log('Upload completed:', JSON.stringify(done, null, 2));
    appendUsageLog({ action: 'upload', file: fileArg, bytes: bytes.length, response: done });
    return;
  }

  if (cmd === 'estimate-adapt' || cmd === 'adapt') {
    const datasetId = args[1];
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs estimate-adapt <dataset_id>');
    const estimate = cmd === 'estimate-adapt';
    const res = await apiJson('POST', `/api/v1/datasets/${datasetId}/adapt`, {
      estimate,
      training_type: 'instruction_dataset',
      column_mapping: {
        prompt: 'prompt',
        completion: 'completion',
      },
      brand_controls: {
        blueprint:
          'NASA-STD-3001 Vol 2 & HIDH space habitat habitability engineering assistant. Preserve exact geometry coordinates, decibel math, clearance thresholds, and never fabricate official flight certification.',
      },
    });
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: cmd, datasetId, response: res });
    return;
  }

  if (cmd === 'index') {
    const datasetId = args[1];
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs index <dataset_id>');
    const res = await apiJson('POST', `/api/v1/datasets/${datasetId}/retrieval-index`, {});
    console.log(JSON.stringify(res, null, 2));
    appendUsageLog({ action: 'retrieval-index', datasetId, response: res });
    return;
  }

  if (cmd === 'estimate-invent' || cmd === 'invent') {
    const rows = Number(args[1] || 200);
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
    const datasetId = args[1];
    if (!datasetId) throw new Error('Usage: adaptionPipeline.mjs train <dataset_id> [--model ...]');
    const modelIdx = args.indexOf('--model');
    const iterIdx = args.indexOf('--max-iterations');
    const model = modelIdx !== -1 ? args[modelIdx + 1] : 'Qwen/Qwen3.5-4B';
    const maxIterations = iterIdx !== -1 ? Number(args[iterIdx + 1]) : 2;
    const res = await apiJson('POST', '/api/v1/autoscientist', {
      dataset_id: datasetId,
      model,
      training_method: 'instruction',
      data_format: 'prompt_completion',
      column_mapping: {
        prompt: 'prompt',
        completion: 'completion',
      },
      max_iterations: maxIterations,
      target_win_rate: 0.75,
      hyperparams: {
        batch_size: 'max',
      },
    });
    console.log('AutoScientist training started:', JSON.stringify(res, null, 2));
    appendUsageLog({ action: 'autoscientist-create', datasetId, model, maxIterations, response: res });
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
