> Historical Stage 4 checkpoint (original source commit 6650eba, 2026-12-11). Statements below about credential availability, live inference, training, credits and GitHub state describe that checkpoint. The full application was subsequently completed; later work is outside this publication stage. See PUBLICATION_PROVENANCE.md.

# Adaption AI Integration & Credit Usage Report

## 1. Verified Adaption Platform Capabilities (OpenAPI `v0.1.40` + `adaption-python`)
- **Base API URL**: `https://api.prod.adaptionlabs.ai`
- **Authentication**: `Authorization: Bearer $ADAPTION_API_KEY` (`pt_live_...` prefix, server-side only)
- **Inference Endpoints Used**:
  - `GET /api/v1/models?type=hosted` — checks live connectivity and enumerates available hosted models.
  - `POST /api/v1/chat/completions` — structured JSON generation (`response_format: { type: "json_schema" | "json_object" }`) with token usage accounting.
  - `POST /api/v1/responses` — supports Inference Stacks (`model: "stack:<slug>"`), connectors, agentic memory, and `file_search` over indexed datasets.
- **Dataset & AutoScientist Endpoints Integrated (`scripts/adaption/adaptionPipeline.mjs`)**:
  - `POST /api/v1/datasets/upload/initiate` & `POST /api/v1/datasets/upload/complete` (upload `.jsonl` splits)
  - `POST /api/v1/datasets/{id}/adapt` (`estimate: true` supported before spending credits)
  - `POST /api/v1/datasets/{id}/retrieval-index` (vector indexing for `file_search`)
  - `POST /api/v1/datasets/invent` (`estimate: true` supported)
  - `POST /api/v1/autoscientist` (SFT requires `>= 1,000` effective rows; `batch_size: "max"` recommended)
  - `GET /api/v1/autoscientist/{id}` & `GET /api/v1/autoscientist/{id}/download` (streams customer-owned `.tgz` LoRA weights)

## 2. Hosted Model Pricing & Credit Guardrails
From `docs.adaptionlabs.ai/inference-stacks/models`:
- `deepseek-v4-flash` (Default): **0.045** input (`0.0015` cached) / **0.14** output credits per 1M tokens (1,048,576 ctx)
- `gemma-4-26b-a4b-it`: **0.077** (`0.043` cached) / **0.26** output (256k ctx, Text + Image)
- `gemma-4-31b-it`: **0.09** (`0.05` cached) / **0.34** output (256k ctx, Text + Image)
- `qwen3.8-27b`: **0.039** (`0.0039` cached) / **1.25** output (262k ctx, Text + Image)
- `qwen3.5-397b`: **0.55** (`0.23` cached) / **3.50** output (131k ctx, Text + Image)

With the default `deepseek-v4-flash` and a 3,000-token context + 500-token structured JSON reply, **1 Copilot query costs ~0.000205 credits** (< 1 credit per 4,800 queries!). Server guardrails default to `20 req/min` and a `25 credits/day` hard cap (`ADAPTION_DAILY_CREDIT_BUDGET`).

## 3. Manual Actions Required From You to Activate Live Adaption Credits & Fine-Tuning
Because no `ADAPTION_API_KEY` exists on this machine yet (and we never fabricate AI outputs or metrics):
1. Register / claim your **1,250 free StarForge 2026 credits** using the official referral link:
   - `https://adaptionlabs.ai/app`
2. Open **Settings → API Keys** (`https://adaptionlabs.ai/app/settings?tab=api_keys`) and create an API key (`pt_live_...`).
3. Create `.env` locally (never committed to Git):
   ```bash
   cp .env.example .env
   # Edit .env and set ADAPTION_API_KEY=pt_live_your_real_key
   ```
4. Verify connectivity (0 credits spent):
   ```bash
   node scripts/adaption/adaptionPipeline.mjs status
   ```
5. Check credit cost estimates **before** spending credits on adaptation/training:
   ```bash
   node scripts/adaption/adaptionPipeline.mjs upload datasets/sft_train.jsonl
   node scripts/adaption/adaptionPipeline.mjs estimate-adapt <dataset_id>
   ```
6. Run base vs. trained evaluation on held-out `datasets/pilot_eval.jsonl` / `datasets/sft_eval.jsonl`:
   ```bash
   npm run adaption:eval -- datasets/pilot_eval.jsonl deepseek-v4-flash
   ```

## 4. Actual Credits Consumed So Far
- **Live Adaption credits consumed during development/build**: **0.000000 credits** (pending your `ADAPTION_API_KEY`). All offline dataset generation (`datasets/sft_train.jsonl`, `datasets/sft_eval.jsonl`), validation tests, and mocked HTTP error-path integration tests ran 100% locally.
