# Deployment

## Public frontend

Website: **https://vineeth1938-dot.github.io/space-habitat-studio/**

The existing `.github/workflows/deploy.yml` builds the Vite frontend and deploys `dist/` through GitHub Pages on pushes to `main` or manual workflow dispatch. Vite uses a relative asset base. GitHub Pages does not run Express, store private API keys or host the optional model runtime.

The offline editor, geometry, deterministic audits and resource studies run in the browser. AI availability depends on a separately deployed backend and credentials.

## Local full stack

```bash
npm ci
cp .env.example .env
# Configure your server-side credentials locally, then:
npm run dev:full
```

The frontend is normally on port 5173; its Vite development proxy sends `/api` to `http://127.0.0.1:8787`. Check the API's `/api/health` endpoint to verify startup. `/api/ai/status` reports AI configuration/availability; a healthy API does not itself establish that an AI provider is configured.

## Separately hosted AI backend

Run the Express service on an appropriate Node.js host behind HTTPS, install locked dependencies, and configure its environment through the host's secret/environment settings. For example:

```dotenv
HOST=0.0.0.0
PORT=8787
ADAPTION_API_KEY=pt_live_replace_with_your_key
ALLOWED_ORIGINS=https://vineeth1938-dot.github.io
```

Choose an Adaption model or a stack/retrieval index your account can access. Keep the daily budget, timeout and rate limits appropriate for the exposed service. The Pages URL's browser origin has no repository path: use `https://vineeth1938-dot.github.io` for CORS, not the full `/space-habitat-studio/` URL.

At frontend build time, set only the public backend location:

```dotenv
VITE_API_BASE_URL=https://your-api.example.com
```

The client appends `/api/...`, so this should be the backend's base origin, not a URL already ending in `/api`. Rebuild the frontend after changing a Vite build-time variable. An HTTPS frontend requires a compatible HTTPS API endpoint.

For GitHub Pages, set the repository **Actions variable** `VITE_API_BASE_URL` under Settings → Secrets and variables → Actions → Variables. The Pages workflow passes this public value to Vite during its build. A repository secret with a different name or a variable set only on the backend will not configure the frontend. After changing the variable, run the Pages deployment again.

### Render service

The AI backend is provisioned as `space-habitat-ai` at **https://space-habitat-ai.onrender.com**, using the free Node web-service plan in Singapore. Build command: `npm ci --include=dev`. Start command: `npm run server:start`. Set `HOST=0.0.0.0`; Render supplies `PORT`. The existing server-side Adaption key, stack/model settings and optional retrieval IDs belong only in Render's private environment settings.

This service allows the Pages browser origin `https://vineeth1938-dot.github.io`. Automatic Render deployments are disabled; explicitly deploy a verified commit when backend code changes. `/api/health` checks the service, and `/api/ai/status` checks provider configuration. Verify an actual Copilot response before calling the integration operational.

The demo service uses 10 AI requests/minute per server-observed IP and a 1-credit process-local daily guard. The current limiter and credit tracker are in memory; restarts, idle shutdowns and multiple instances reset or separate these counters. They are not a durable account-wide spending limit. Monitor the provider account's usage independently.

Render free instances sleep after 15 minutes of inactivity and can take about a minute to wake. The frontend permits startup time and distinguishes AI availability from local rule checks. See [Render's free-service limits](https://render.com/docs/free). When no backend is configured on GitHub Pages, the frontend avoids sending AI requests to the static host; local safety/privacy checks remain available and are labeled as local results.

Never put API keys, model-provider tokens or other secrets in `VITE_*`, repository files, browser storage or static assets. The repository does not provision your production backend or grant access to private Adaption resources.

## CI and maintenance

`ci.yml` runs tests, TypeScript checks and the production build on Node.js 24 for pull requests, pushes to `main`, and manual dispatch. It performs no deployment, model training, dataset generation or paid inference. The separate Pages workflow remains responsible for deployment.

Documentation-only maintenance may use GitHub's supported `[skip ci]` commit marker to avoid an unnecessary Pages redeployment. A manual CI dispatch can still verify that exact commit independently. Application releases should pass the relevant checks and follow the project's controlled publication process.

## Optional local models

Model checkpoints and runtime binaries are intentionally excluded from Git. The conversion/preparation scripts are advanced tooling, not application-startup requirements. Use separately preserved artifacts and verify their exact identity and redistribution permissions before any model release. Do not retrain or regenerate data simply to start the studio.
