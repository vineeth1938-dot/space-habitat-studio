import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

export interface ModelPricingRate {
  inputPer1M: number;
  cachedInputPer1M: number;
  outputPer1M: number;
  contextLength: number;
}

/**
 * Verified credit pricing per 1M tokens from Adaption API docs (`inference-stacks/models.mdx`).
 */
export const ADAPTION_MODEL_PRICING: Record<string, ModelPricingRate> = {
  'deepseek-v4-flash': {
    inputPer1M: 0.045,
    cachedInputPer1M: 0.0015,
    outputPer1M: 0.14,
    contextLength: 1048576,
  },
  'gemma-4-26b-a4b-it': {
    inputPer1M: 0.077,
    cachedInputPer1M: 0.043,
    outputPer1M: 0.26,
    contextLength: 256000,
  },
  'gemma-4-31b-it': {
    inputPer1M: 0.09,
    cachedInputPer1M: 0.05,
    outputPer1M: 0.34,
    contextLength: 256000,
  },
  'qwen3.8-27b': {
    inputPer1M: 0.039,
    cachedInputPer1M: 0.0039,
    outputPer1M: 1.25,
    contextLength: 262144,
  },
  'qwen3.5-397b': {
    inputPer1M: 0.55,
    cachedInputPer1M: 0.23,
    outputPer1M: 3.5,
    contextLength: 131072,
  },
  'glm-5.3-flash': {
    inputPer1M: 0.15,
    cachedInputPer1M: 0.03,
    outputPer1M: 0.5,
    contextLength: 1048576,
  },
  'glm-5.2': {
    inputPer1M: 1.4,
    cachedInputPer1M: 0.26,
    outputPer1M: 4.4,
    contextLength: 786432,
  },
  'nemotron-SEA-LION-v4.8-120b-a12b': {
    inputPer1M: 0.08,
    cachedInputPer1M: 0.016,
    outputPer1M: 0.45,
    contextLength: 262144,
  },
  'qwen-SEA-LION-v5-397b-a17b-plus': {
    inputPer1M: 0.55,
    cachedInputPer1M: 0.23,
    outputPer1M: 3.5,
    contextLength: 262144,
  },
  'deepseek-v4.1-flash-1017': {
    inputPer1M: 0.045,
    cachedInputPer1M: 0.0015,
    outputPer1M: 0.14,
    contextLength: 1048576,
  },
};

export interface ServerConfig {
  host: string;
  port: number;
  adaptionApiKey: string;
  adaptionBaseUrl: string;
  adaptionModel: string;
  adaptionStackSlug: string;
  adaptionRetrievalDatasetIds: string[];
  adaptionReasoningEffort: 'none' | 'low' | 'high';
  adaptionComplexModel: string;
  finetunedBaseUrl: string;
  finetunedModel: string;
  timeoutMs: number;
  rateLimitPerMin: number;
  dailyCreditBudget: number;
  allowedOrigins: string[];
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function parsePositiveFloat(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function isConfiguredApiKey(rawKey: string | undefined): boolean {
  if (!rawKey) return false;
  const trimmed = rawKey.trim();
  if (trimmed.length < 12) return false;
  if (trimmed.includes('replace_with') || trimmed.includes('YOUR_') || trimmed === 'changeme') {
    return false;
  }
  return true;
}

export function getServerConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  const defaultOrigins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
    'http://127.0.0.1:4173',
  ];
  const envOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : defaultOrigins;

  const retrievalIds = process.env.ADAPTION_RETRIEVAL_DATASET_IDS
    ? process.env.ADAPTION_RETRIEVAL_DATASET_IDS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const rawEffort = (process.env.ADAPTION_REASONING_EFFORT || '').trim().toLowerCase();
  const adaptionReasoningEffort: 'none' | 'low' | 'high' =
    rawEffort === 'low' || rawEffort === 'high' ? rawEffort : 'none';

  const base: ServerConfig = {
    host: process.env.HOST?.trim() || '127.0.0.1',
    port: parsePositiveInt(process.env.PORT, 8787, 1, 65535),
    adaptionApiKey: process.env.ADAPTION_API_KEY?.trim() || '',
    adaptionBaseUrl: (process.env.ADAPTION_BASE_URL?.trim() || 'https://api.prod.adaptionlabs.ai').replace(
      /\/+$/,
      ''
    ),
    adaptionModel: process.env.ADAPTION_MODEL?.trim() || 'gemma-4-31b-it',
    adaptionStackSlug: process.env.ADAPTION_STACK_SLUG?.trim() || '',
    adaptionRetrievalDatasetIds: retrievalIds,
    adaptionReasoningEffort,
    adaptionComplexModel: process.env.ADAPTION_COMPLEX_MODEL?.trim() || '',
    finetunedBaseUrl: (process.env.ADAPTION_FINETUNED_BASE_URL?.trim() || '').replace(/\/+$/, ''),
    finetunedModel: process.env.ADAPTION_FINETUNED_MODEL?.trim() || '',
    timeoutMs: parsePositiveInt(process.env.ADAPTION_TIMEOUT_MS, 45000, 100, 120000),
    rateLimitPerMin: parsePositiveInt(process.env.ADAPTION_RATE_LIMIT_PER_MIN, 20, 1, 1000),
    dailyCreditBudget: parsePositiveFloat(process.env.ADAPTION_DAILY_CREDIT_BUDGET, 25, 0.1, 1250),
    allowedOrigins: envOrigins,
  };

  return {
    ...base,
    ...overrides,
  };
}

export function estimateTokenCredits(
  model: string,
  inputTokens: number,
  cachedInputTokens: number,
  outputTokens: number
): number {
  const rate = ADAPTION_MODEL_PRICING[model] ?? ADAPTION_MODEL_PRICING['gemma-4-31b-it'];
  const uncachedIn = Math.max(0, inputTokens - cachedInputTokens);
  const credits =
    (uncachedIn / 1_000_000) * rate.inputPer1M +
    (cachedInputTokens / 1_000_000) * rate.cachedInputPer1M +
    (outputTokens / 1_000_000) * rate.outputPer1M;
  return Number(credits.toFixed(6));
}
