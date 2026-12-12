import express, { NextFunction, Request, Response } from 'express';
import { pathToFileURL } from 'node:url';
import { AdaptionClient, FetchLike } from './adaptionClient';
import { ServerConfig, getServerConfig } from './config';
import { createAiRouter } from './routes/aiRoutes';
import { createCorsMiddleware, createRateLimitMiddleware } from './security';

export interface CreateAppOptions {
  config?: ServerConfig;
  fetchImpl?: FetchLike;
}

export function createApp(options: CreateAppOptions = {}) {
  const config = options.config ?? getServerConfig();
  const adaptionClient = new AdaptionClient(config, options.fetchImpl);

  const app = express();
  app.disable('x-powered-by');
  app.use(createCorsMiddleware(config.allowedOrigins));
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'space-habitat-adaption-proxy' });
  });

  app.use('/api/ai', createRateLimitMiddleware(config.rateLimitPerMin), createAiRouter(adaptionClient));

  // Handle oversized payloads & invalid JSON bodies safely without stack trace or secret leakage
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.status(413).json({
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds 256 KB security limit.',
      });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        error: 'INVALID_JSON',
        message: 'Request body must be valid JSON.',
      });
      return;
    }
    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Unexpected server error.',
    });
  });

  return { app, config, adaptionClient };
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const { app, config } = createApp();
  app.listen(config.port, config.host, () => {
    const modeLabel =
      config.finetunedBaseUrl && config.finetunedModel
        ? `finetuned (${config.finetunedModel})`
        : config.adaptionApiKey && !config.adaptionApiKey.includes('replace_with')
          ? config.adaptionStackSlug
            ? `stack (stack/${config.adaptionStackSlug})`
            : `adaption (${config.adaptionModel})`
          : 'unconfigured (awaiting ADAPTION_API_KEY in .env)';
    console.log(
      `[API] Space Habitat AI proxy listening on http://${config.host}:${config.port} — mode=${modeLabel}`
    );
  });
}
