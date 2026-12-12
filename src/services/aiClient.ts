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
const PAGES_WITHOUT_API = !API_BASE && typeof window !== 'undefined' &&
  (window.location.hostname === 'github.io' || window.location.hostname.endsWith('.github.io'));
const BACKEND_SETUP_MESSAGE =
  'Live AI is not connected to this website yet. Local safety checks and Auto-Optimize remain available.';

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
  timeoutMs = 120000
): Promise<TRes> {
  if (PAGES_WITHOUT_API) {
    throw new AiClientError('BACKEND_NOT_CONFIGURED', 503, BACKEND_SETUP_MESSAGE);
  }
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
      throw new AiClientError(
        'INVALID_RESPONSE', res.status,
        `The AI service returned an unexpected response (HTTP ${res.status}). Check the backend connection or try again after it starts.`
      );
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new AiClientError('INVALID_RESPONSE', res.status, 'The AI service returned an invalid response. Please try again.');
    }
    if (!res.ok) {
      const fallback = `AI service request failed (HTTP ${res.status}). Please try again.`;
      throw new AiClientError(
        String(payload?.error || `HTTP_${res.status}`),
        res.status,
        typeof payload.message === 'string' && !/[<>]/.test(payload.message)
          ? payload.message.slice(0, 500)
          : fallback
      );
    }
    return payload as TRes;
  } catch (err) {
    if (err instanceof AiClientError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AiClientError('TIMEOUT', 504, 'The AI service took too long to respond. It may be starting up; please try again.');
    }
    throw new AiClientError(
      'BACKEND_UNAVAILABLE',
      0,
      'The AI service could not be reached. Local safety checks and Auto-Optimize remain available.'
    );
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function unavailableStatus(configMissing = false): AiServiceStatus {
  return {
    backendReachable: false,
    adaptionConfigured: false,
    adaptionReachable: false,
    activeModel: '',
    mode: 'unconfigured',
    availableModels: [],
    credits: {
      sessionRequests: 0,
      sessionInputTokens: 0,
      sessionCachedTokens: 0,
      sessionOutputTokens: 0,
      sessionEstimatedCredits: 0,
      dailyBudgetCredits: 0,
      remainingBudgetCredits: 0,
    },
    errorCode: configMissing ? 'BACKEND_NOT_CONFIGURED' : 'BACKEND_UNAVAILABLE',
    errorMessage: configMissing ? BACKEND_SETUP_MESSAGE :
      'The AI service is unavailable or starting up. Refresh AI Status to retry. Local safety checks and Auto-Optimize remain available.',
    disclaimer:
      'Design Evaluation Notice: Scores and AI recommendations are engineering heuristics informed by NASA-STD-3001 & HIDH guidelines—NOT formal NASA flight certification.',
  };
}

export async function fetchAiStatus(): Promise<AiServiceStatus> {
  if (PAGES_WITHOUT_API) return unavailableStatus(true);
  const controller = new AbortController();
  // Free backend instances may take about a minute to wake after idle.
  const timer = globalThis.setTimeout(() => controller.abort(), 75000);
  try {
    const res = await fetch(`${API_BASE}/api/ai/status`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const status = await res.json();
    if (typeof status?.backendReachable !== 'boolean' || typeof status?.adaptionConfigured !== 'boolean') {
      throw new Error('Invalid AI status response');
    }
    return status as AiServiceStatus;
  } catch {
    return unavailableStatus();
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
