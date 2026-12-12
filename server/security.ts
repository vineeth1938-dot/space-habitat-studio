import { NextFunction, Request, Response } from 'express';
import { AiCreditSummary } from '../src/types/ai';
import { estimateTokenCredits } from './config';

/**
 * Strips any potential bearer tokens or Adaption API keys before logging or surfacing errors.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/pt_live_[A-Za-z0-9_-]{4,}/g, 'pt_live_[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{6,}/gi, 'Bearer [REDACTED]')
    .replace(/ADAPTION_API_KEY\s*=\s*\S+/gi, 'ADAPTION_API_KEY=[REDACTED]');
}

/**
 * Strict CORS middleware:
 * - Allows requests with no Origin header (same-origin curl/server/Vite proxy)
 * - Allows configured origins only
 * - Rejects disallowed browser origins with HTTP 403
 */
export function createCorsMiddleware(allowedOrigins: string[]) {
  const normalizedAllowed = new Set(
    allowedOrigins.map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)
  );

  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin?.trim().replace(/\/+$/, '');
    if (!origin) {
      next();
      return;
    }

    if (!normalizedAllowed.has(origin)) {
      res.status(403).json({
        error: 'CORS_ORIGIN_FORBIDDEN',
        message: 'Origin is not permitted to access this Adaption AI proxy.',
      });
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}

/**
 * In-memory per-IP sliding window rate limiter to prevent uncontrolled credit drain.
 */
export function createRateLimitMiddleware(maxRequestsPerMin: number, windowMs = 60_000) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    // Allow lightweight status checks without consuming AI inference quota
    if (req.method === 'GET' && req.path === '/status') {
      next();
      return;
    }

    const clientIp =
      (typeof req.ip === 'string' && req.ip) ||
      req.socket.remoteAddress ||
      'local';
    const now = Date.now();
    const recent = (hits.get(clientIp) ?? []).filter((ts) => now - ts < windowMs);

    if (recent.length >= maxRequestsPerMin) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Rate limit exceeded (${maxRequestsPerMin} AI requests/min). Retry in ${retryAfterSec}s.`,
        retryAfterSec,
      });
      return;
    }

    recent.push(now);
    hits.set(clientIp, recent);
    next();
  };
}

/**
 * Tracks session & rolling 24h credit usage to guard participant Adaption credit balances.
 */
export class CreditBudgetTracker {
  private dayKey: string;
  private requests = 0;
  private inputTokens = 0;
  private cachedTokens = 0;
  private outputTokens = 0;
  private creditsSpent = 0;
  private readonly dailyBudgetCredits: number;

  constructor(dailyBudgetCredits: number) {
    this.dailyBudgetCredits = dailyBudgetCredits;
    this.dayKey = this.currentDayKey();
  }

  private currentDayKey(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private rolloverIfNeeded(): void {
    const today = this.currentDayKey();
    if (today !== this.dayKey) {
      this.dayKey = today;
      this.requests = 0;
      this.inputTokens = 0;
      this.cachedTokens = 0;
      this.outputTokens = 0;
      this.creditsSpent = 0;
    }
  }

  canSpend(): boolean {
    this.rolloverIfNeeded();
    return this.creditsSpent < this.dailyBudgetCredits;
  }

  recordUsage(
    model: string,
    inputTokens: number,
    cachedTokens: number,
    outputTokens: number
  ): number {
    this.rolloverIfNeeded();
    const cost = estimateTokenCredits(model, inputTokens, cachedTokens, outputTokens);
    this.requests += 1;
    this.inputTokens += inputTokens;
    this.cachedTokens += cachedTokens;
    this.outputTokens += outputTokens;
    this.creditsSpent = Number((this.creditsSpent + cost).toFixed(6));
    return cost;
  }

  getSummary(): AiCreditSummary {
    this.rolloverIfNeeded();
    return {
      sessionRequests: this.requests,
      sessionInputTokens: this.inputTokens,
      sessionCachedTokens: this.cachedTokens,
      sessionOutputTokens: this.outputTokens,
      sessionEstimatedCredits: this.creditsSpent,
      dailyBudgetCredits: this.dailyBudgetCredits,
      remainingBudgetCredits: Number(
        Math.max(0, this.dailyBudgetCredits - this.creditsSpent).toFixed(6)
      ),
    };
  }
}
