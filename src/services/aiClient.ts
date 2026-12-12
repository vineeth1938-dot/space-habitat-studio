import {
  AiCompareExplainResponse,
  AiOptimizeResponse,
  AiServiceStatus,
  CopilotMessage,
  CopilotResponse,
  NlGenerateResponse,
  SafetyAnalysisResponse,
} from '../types/ai';
import { LayoutSnapshot, MissionConfig, ZoneNode } from '../types/habitat';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') || '';

export class AiClientError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'AiClientError';
    this.code = code;
    this.status = status;
  }
}

async function apiPost<TReq, TRes>(
  path: string,
  body: TReq,
  timeoutMs = 35000
): Promise<TRes> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let payload: any;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: 'INVALID_RESPONSE', message: text || `HTTP ${res.status}` };
    }
    if (!res.ok) {
      throw new AiClientError(
        String(payload?.error || `HTTP_${res.status}`),
        res.status,
        String(payload?.message || `AI service request failed (HTTP ${res.status}).`)
      );
    }
    return payload as TRes;
  } catch (err) {
    if (err instanceof AiClientError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AiClientError('TIMEOUT', 504, 'AI backend request timed out.');
    }
    throw new AiClientError(
      'BACKEND_UNAVAILABLE',
      0,
      'Local AI backend is unreachable. Deterministic CAD & NASA-STD-3001 tools remain fully available.'
    );
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function fetchAiStatus(): Promise<AiServiceStatus> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${API_BASE}/api/ai/status`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as AiServiceStatus;
  } catch {
    return {
      backendReachable: false,
      adaptionConfigured: false,
      adaptionReachable: false,
      activeModel: 'deepseek-v4-flash',
      mode: 'unconfigured',
      availableModels: [],
      credits: {
        sessionRequests: 0,
        sessionInputTokens: 0,
        sessionCachedTokens: 0,
        sessionOutputTokens: 0,
        sessionEstimatedCredits: 0,
        dailyBudgetCredits: 25,
        remainingBudgetCredits: 25,
      },
      errorCode: 'BACKEND_UNAVAILABLE',
      errorMessage:
        'Start backend with `npm run dev:full` (or `npm run server:dev`) to enable live Adaption AI features. All CAD & deterministic NASA-STD-3001 checks work offline.',
      disclaimer:
        'Design Evaluation Notice: Scores and AI recommendations are engineering heuristics informed by NASA-STD-3001 & HIDH guidelines—NOT formal NASA flight certification.',
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function askHabitatCopilot(params: {
  question: string;
  mission: MissionConfig;
  zones: ZoneNode[];
  activeDeck: number;
  history: Pick<CopilotMessage, 'role' | 'content'>[];
}): Promise<CopilotResponse> {
  return apiPost('/api/ai/copilot', params);
}

export function runAiSafetyAnalysis(params: {
  mission: MissionConfig;
  zones: ZoneNode[];
  activeDeck: number;
}): Promise<SafetyAnalysisResponse> {
  return apiPost('/api/ai/analyze', params);
}

export function runAiHybridOptimize(params: {
  mission: MissionConfig;
  zones: ZoneNode[];
  activeDeck: number;
  goal?: string;
}): Promise<AiOptimizeResponse> {
  return apiPost('/api/ai/optimize', params);
}

export function generateHabitatFromNaturalLanguage(params: {
  prompt: string;
  clarifications?: {
    crewSize?: number;
    durationDays?: number;
    gravity?: '0g' | '1/6g' | '3/8g';
    decks?: number;
    hullType?: 'rigid_cylinder' | 'inflatable' | 'surface_dome';
  };
}): Promise<NlGenerateResponse> {
  return apiPost('/api/ai/generate-habitat', params);
}

export function explainCompareTradeStudy(params: {
  baseline: Pick<LayoutSnapshot, 'name' | 'mission' | 'zones'>;
  candidate: Pick<LayoutSnapshot, 'name' | 'mission' | 'zones'>;
}): Promise<AiCompareExplainResponse> {
  return apiPost('/api/ai/compare-explain', params);
}
