import { z } from 'zod';
import { AiUsageTelemetry } from '../src/types/ai';
import { ServerConfig, isConfiguredApiKey } from './config';
import { CreditBudgetTracker, redactSecrets } from './security';

export type AdaptionErrorCode =
  | 'ADAPTION_NOT_CONFIGURED'
  | 'ADAPTION_AUTH_FAILED'
  | 'ADAPTION_RATE_LIMITED'
  | 'ADAPTION_TIMEOUT'
  | 'ADAPTION_BUDGET_EXCEEDED'
  | 'ADAPTION_UPSTREAM_ERROR'
  | 'ADAPTION_INVALID_RESPONSE';

export class AdaptionApiError extends Error {
  readonly code: AdaptionErrorCode;
  readonly statusCode: number;

  constructor(code: AdaptionErrorCode, statusCode: number, message: string) {
    super(redactSecrets(message));
    this.name = 'AdaptionApiError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface AdaptionAvailabilityResult {
  configured: boolean;
  reachable: boolean;
  mode: 'hosted' | 'stack' | 'finetuned' | 'unconfigured';
  activeModel: string;
  availableModels: string[];
  errorCode?: string;
  errorMessage?: string;
}

export interface StructuredCompletionParams<T> {
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  zodSchema: z.ZodType<T>;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

export interface StructuredCompletionResult<T> {
  data: T;
  usage: AiUsageTelemetry;
}

export type FetchLike = typeof fetch;

function extractJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export class AdaptionClient {
  private readonly config: ServerConfig;
  private readonly fetchImpl: FetchLike;
  readonly budgetTracker: CreditBudgetTracker;
  private cachedModels: { atMs: number; result: AdaptionAvailabilityResult } | null = null;

  constructor(config: ServerConfig, fetchImpl: FetchLike = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.budgetTracker = new CreditBudgetTracker(config.dailyCreditBudget);
  }

  getMode(): 'hosted' | 'stack' | 'finetuned' | 'unconfigured' {
    if (this.config.finetunedBaseUrl && this.config.finetunedModel) return 'finetuned';
    if (!isConfiguredApiKey(this.config.adaptionApiKey)) return 'unconfigured';
    if (this.config.adaptionStackSlug) return 'stack';
    return 'hosted';
  }

  getActiveModelId(): string {
    const mode = this.getMode();
    if (mode === 'finetuned') return this.config.finetunedModel;
    if (mode === 'stack') return `stack:${this.config.adaptionStackSlug}`;
    return this.config.adaptionModel;
  }

  isConfigured(): boolean {
    return this.getMode() !== 'unconfigured';
  }

  async checkAvailability(forceRefresh = false): Promise<AdaptionAvailabilityResult> {
    const mode = this.getMode();
    const activeModel = this.getActiveModelId();

    if (mode === 'unconfigured') {
      return {
        configured: false,
        reachable: false,
        mode: 'unconfigured',
        activeModel,
        availableModels: [],
        errorCode: 'ADAPTION_NOT_CONFIGURED',
        errorMessage:
          'ADAPTION_API_KEY is not configured in server .env. Deterministic NASA-STD-3001 CAD & Auto-Optimize remain fully functional.',
      };
    }

    if (!forceRefresh && this.cachedModels && Date.now() - this.cachedModels.atMs < 60_000) {
      return this.cachedModels.result;
    }

    const baseUrl =
      mode === 'finetuned' ? this.config.finetunedBaseUrl : this.config.adaptionBaseUrl;
    const url =
      mode === 'finetuned' ? `${baseUrl}/v1/models` : `${baseUrl}/api/v1/models?type=hosted`;

    try {
      const headers: Record<string, string> = {};
      if (isConfiguredApiKey(this.config.adaptionApiKey)) {
        headers.Authorization = `Bearer ${this.config.adaptionApiKey}`;
      }
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(Math.min(this.config.timeoutMs, 8000)),
      });

      if (res.status === 401 || res.status === 403) {
        const fail: AdaptionAvailabilityResult = {
          configured: true,
          reachable: false,
          mode,
          activeModel,
          availableModels: [],
          errorCode: 'ADAPTION_AUTH_FAILED',
          errorMessage: 'Adaption API key authentication failed (HTTP 401/403). Check .env ADAPTION_API_KEY.',
        };
        this.cachedModels = { atMs: Date.now(), result: fail };
        return fail;
      }

      if (!res.ok) {
        const fail: AdaptionAvailabilityResult = {
          configured: true,
          reachable: false,
          mode,
          activeModel,
          availableModels: [],
          errorCode: 'ADAPTION_UPSTREAM_ERROR',
          errorMessage: `Adaption models endpoint returned HTTP ${res.status}.`,
        };
        this.cachedModels = { atMs: Date.now(), result: fail };
        return fail;
      }

      const body = (await res.json()) as { data?: Array<{ id?: string }> };
      const availableModels = Array.isArray(body?.data)
        ? body.data.map((m) => String(m?.id || '')).filter(Boolean)
        : [];

      const ok: AdaptionAvailabilityResult = {
        configured: true,
        reachable: true,
        mode,
        activeModel,
        availableModels,
      };
      this.cachedModels = { atMs: Date.now(), result: ok };
      return ok;
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      const fail: AdaptionAvailabilityResult = {
        configured: true,
        reachable: false,
        mode,
        activeModel,
        availableModels: [],
        errorCode: isTimeout ? 'ADAPTION_TIMEOUT' : 'ADAPTION_UPSTREAM_ERROR',
        errorMessage: redactSecrets(
          err instanceof Error ? err.message : 'Unable to reach Adaption API.'
        ),
      };
      return fail;
    }
  }

  async runStructuredCompletion<T>(
    params: StructuredCompletionParams<T>
  ): Promise<StructuredCompletionResult<T>> {
    const mode = this.getMode();
    if (mode === 'unconfigured') {
      throw new AdaptionApiError(
        'ADAPTION_NOT_CONFIGURED',
        503,
        'Adaption AI is unavailable because ADAPTION_API_KEY is not set in server .env.'
      );
    }

    if (!this.budgetTracker.canSpend()) {
      throw new AdaptionApiError(
        'ADAPTION_BUDGET_EXCEEDED',
        429,
        `Daily Adaption credit safety cap (${this.config.dailyCreditBudget} credits) reached.`
      );
    }

    const t0 = Date.now();
    const model = this.getActiveModelId();
    const temperature = params.temperature ?? 0.15;
    const maxTokens = params.maxTokens ?? 1400;

    if (mode === 'stack') {
      return this.callResponsesApi(params, model, temperature, maxTokens, t0);
    }

    const baseUrl =
      mode === 'finetuned' ? this.config.finetunedBaseUrl : this.config.adaptionBaseUrl;
    const endpointUrl =
      mode === 'finetuned'
        ? `${baseUrl}/v1/chat/completions`
        : `${baseUrl}/api/v1/chat/completions`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (isConfiguredApiKey(this.config.adaptionApiKey)) {
      headers.Authorization = `Bearer ${this.config.adaptionApiKey}`;
    }

    const executeChatCall = async (useStrictSchema: boolean) => {
      const responseFormat = useStrictSchema
        ? {
            type: 'json_schema',
            json_schema: {
              name: params.schemaName,
              strict: true,
              schema: params.jsonSchema,
            },
          }
        : { type: 'json_object' };

      const payload = {
        model,
        temperature,
        max_tokens: maxTokens,
        response_format: responseFormat,
        messages: [
          {
            role: 'system',
            content: `${params.systemPrompt}\n\nRespond strictly with valid JSON matching the requested schema.`,
          },
          { role: 'user', content: params.userPrompt },
        ],
      };

      const res = await this.performFetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      return res;
    };

    let response = await executeChatCall(true);
    // Clean fallback to json_object if a specific hosted/finetuned backend rejects json_schema
    if (response.status === 400 || response.status === 422) {
      response = await executeChatCall(false);
    }

    if (!response.ok) {
      await this.throwHttpError(response);
    }

    const rawBody = await this.safeParseJsonResponse(response);
    const contentText = rawBody?.choices?.[0]?.message?.content;
    if (typeof contentText !== 'string' || contentText.trim().length === 0) {
      throw new AdaptionApiError(
        'ADAPTION_INVALID_RESPONSE',
        502,
        'Adaption API returned an empty completion payload.'
      );
    }

    const parsedData = this.validateJsonContent(contentText, params.zodSchema);

    const inputTokens = Number(rawBody?.usage?.prompt_tokens ?? 0) || 0;
    const cachedTokens = Number(rawBody?.usage?.prompt_tokens_details?.cached_tokens ?? 0) || 0;
    const outputTokens = Number(rawBody?.usage?.completion_tokens ?? 0) || 0;
    const credits = this.budgetTracker.recordUsage(
      model,
      inputTokens,
      cachedTokens,
      outputTokens
    );

    return {
      data: parsedData,
      usage: {
        model: String(rawBody?.model || model),
        endpoint: mode === 'finetuned' ? 'finetuned' : 'chat_completions',
        latencyMs: Date.now() - t0,
        inputTokens,
        cachedInputTokens: cachedTokens,
        outputTokens,
        estimatedCredits: credits,
      },
    };
  }

  private async callResponsesApi<T>(
    params: StructuredCompletionParams<T>,
    model: string,
    temperature: number,
    maxTokens: number,
    t0: number
  ): Promise<StructuredCompletionResult<T>> {
    const endpointUrl = `${this.config.adaptionBaseUrl}/api/v1/responses`;
    const res = await this.performFetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.adaptionApiKey}`,
      },
      body: JSON.stringify({
        model,
        instructions: `${params.systemPrompt}\n\nReturn strictly valid JSON only (no markdown fences) matching schema: ${JSON.stringify(params.jsonSchema)}`,
        input: params.userPrompt,
        temperature,
        max_output_tokens: maxTokens,
      }),
    });

    if (!res.ok) {
      await this.throwHttpError(res);
    }

    const rawBody = await this.safeParseJsonResponse(res);
    const outputText = rawBody?.output_text;
    if (typeof outputText !== 'string' || outputText.trim().length === 0) {
      throw new AdaptionApiError(
        'ADAPTION_INVALID_RESPONSE',
        502,
        'Adaption Responses API returned an empty output_text field.'
      );
    }

    const parsedData = this.validateJsonContent(outputText, params.zodSchema);

    const inputTokens = Number(rawBody?.usage?.input_tokens ?? 0) || 0;
    const cachedTokens = Number(rawBody?.usage?.input_tokens_details?.cached_tokens ?? 0) || 0;
    const outputTokens = Number(rawBody?.usage?.output_tokens ?? 0) || 0;
    const pricingModel = this.config.adaptionModel;
    const credits = this.budgetTracker.recordUsage(
      pricingModel,
      inputTokens,
      cachedTokens,
      outputTokens
    );

    return {
      data: parsedData,
      usage: {
        model: String(rawBody?.model || model),
        endpoint: 'responses',
        latencyMs: Date.now() - t0,
        inputTokens,
        cachedInputTokens: cachedTokens,
        outputTokens,
        estimatedCredits: credits,
      },
    };
  }

  private async performFetch(url: string, init: RequestInit): Promise<globalThis.Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      if (isTimeout) {
        throw new AdaptionApiError(
          'ADAPTION_TIMEOUT',
          504,
          `Adaption API request timed out after ${this.config.timeoutMs}ms.`
        );
      }
      throw new AdaptionApiError(
        'ADAPTION_UPSTREAM_ERROR',
        502,
        err instanceof Error ? err.message : 'Network error calling Adaption API.'
      );
    }
  }

  private async throwHttpError(response: globalThis.Response): Promise<never> {
    let detail = '';
    try {
      const txt = await response.text();
      detail = txt.slice(0, 260);
    } catch {
      detail = '';
    }

    if (response.status === 401 || response.status === 403) {
      throw new AdaptionApiError(
        'ADAPTION_AUTH_FAILED',
        401,
        'Adaption authentication failed. Verify ADAPTION_API_KEY on the server.'
      );
    }
    if (response.status === 429) {
      throw new AdaptionApiError(
        'ADAPTION_RATE_LIMITED',
        429,
        `Adaption upstream rate limit reached (HTTP 429). ${detail}`
      );
    }
    throw new AdaptionApiError(
      'ADAPTION_UPSTREAM_ERROR',
      502,
      `Adaption API failed with HTTP ${response.status}: ${detail}`
    );
  }

  private async safeParseJsonResponse(response: globalThis.Response): Promise<Record<string, any>> {
    try {
      return (await response.json()) as Record<string, any>;
    } catch {
      throw new AdaptionApiError(
        'ADAPTION_INVALID_RESPONSE',
        502,
        'Adaption API returned non-JSON HTTP response.'
      );
    }
  }

  private validateJsonContent<T>(contentText: string, zodSchema: z.ZodType<T>): T {
    let jsonObj: unknown;
    try {
      jsonObj = JSON.parse(extractJsonText(contentText));
    } catch {
      throw new AdaptionApiError(
        'ADAPTION_INVALID_RESPONSE',
        502,
        'Adaption model response was not valid JSON.'
      );
    }

    const validated = zodSchema.safeParse(jsonObj);
    if (!validated.success) {
      throw new AdaptionApiError(
        'ADAPTION_INVALID_RESPONSE',
        502,
        `Adaption JSON did not satisfy contract: ${validated.error.issues[0]?.message ?? 'schema mismatch'}`
      );
    }
    return validated.data;
  }
}
