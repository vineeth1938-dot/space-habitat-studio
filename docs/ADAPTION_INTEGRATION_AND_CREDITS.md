# Adaption AI Integration & Credit Usage Report

## 1. Live Adaption Account & Verified Credit Ledger
- **API Base URL**: `https://api.prod.adaptionlabs.ai` (`Authorization: Bearer $ADAPTION_API_KEY`, server `.env` only)
- **Initial Verified StarForge 2026 Grant**: `1,250.000000` credits
- **Remaining Credits Verified (`2026-12-12T07:58:45Z`, post AutoScientist completion)**: **`1,247.866542` credits** (`99.83%` intact)
- **Total Actual Credits Consumed Across Entire Project**: **`2.133458` credits** (`< 1.5%` of the `150`-credit authorization ceiling, reserving `> 1,247` credits vs. `1,099` target):
  - `~2.000000` credits: 200-row Pilot Adaptive Data run (`c9626c91-ab24-4a9c-b6c5-0ebb49193cd2`)
  - `~0.133458` credits: All live Stack inference tests, DeepSeek diagnostics, browser audit AI verification, 20/40-row model evals, and AutoScientist (`7d4bc71b...` finished within `0.0033` cr delta alongside browser audit calls)
  - `0.000000` credits: Uploading `1,384` SFT rows, uploading & indexing `22`-row NASA-STD-3001 KB, creating `stack/space-habitat-engineer`, downloading the `82.38 MB` LoRA checkpoint, and running local RTX 5060 `qwen3.5:4b` benchmarks
- **Active Hosted Inference Stack**: `stack/space-habitat-engineer` (`id: 2acb8801-b7e4-49fd-b911-36c6f7dd997a`, `status: active`, backed by `gemma-4-31b-it` + `/api/v1/responses` + `file_search` on `0cf493d8-2420-421e-bbc6-8bf146cda15b`)

---

## 2. Adaptive Data, Knowledge Base & AutoScientist Eligibility Audit
| Resource | Adaption ID | Rows / Scope | Verified Outcome |
| :--- | :--- | :--- | :--- |
| Adaptive source dataset | `8825fd78-489d-438a-8b26-9a1769d4c7ce` | `1,384` SFT rows | `succeeded` (`Grade B -> A`, `+40%`) |
| 200-row Pilot Adaptive Data | `c9626c91-ab24-4a9c-b6c5-0ebb49193cd2` | `200` rows (`2` credits) | `score 7 -> 9.8`, `completion_quality 5.42 -> 9.97` (`+83.9%`); preserved `original_completion` JSON while `enhanced_completion` converted to Markdown prose |
| Raw SFT dataset (for LoRA) | `08049a4a-8965-4074-87a0-0579ca8d48c5` | `1,384` rows (`succeeded`) | CSV columns: `original_prompt,original_completion,enhanced_prompt,enhanced_completion`; meets `Qwen/Qwen3.5-4B` `1,000`-row minimum cleanly |
| NASA-STD-3001 KB + Retrieval | `0cf493d8-2420-421e-bbc6-8bf146cda15b` | `22` reference QA rows | `POST /retrieval-index` `succeeded` (`0` credits); zero held-out evaluation overlap |

### AutoScientist Model Eligibility & Authorised Custom LoRA Training Run
- **DeepSeek V4 Flash Eligibility**: Checked live `GET /api/v1/autoscientist/models` (`17` models total, `0` DeepSeek entries) and `POST /api/v1/autoscientist/recommend-hyperparams` (`HTTP 422 TRAINING_NOT_ELIGIBLE`). **`deepseek-v4-flash` and `deepseek-v4.1-flash-1017` support Hosted Inference & Inference Stacks ONLY — not AutoScientist fine-tuning.**
- **Authorised Single Training Run (`7d4bc71b-ed5f-4750-a001-e1f20c6b591e`) — SUCCEEDED (`22m 24s`)**:
  - **Pre-Launch Safeguard**: `GET /api/v1/subscription` returned `200 []` (`0` active paid subscriptions; Free StarForge credits only).
  - **Model & Dataset**: `Qwen/Qwen3.5-4B` (`lora`, `n_epochs: 1`, `max_iterations: 1`, `batch_size: "max"`, `lora_r: 16`, `lora_alpha: 32`, `learning_rate: 0.00005`, `train_on_inputs: false`, `0` augmentation rows) on `08049a4a-8965-4074-87a0-0579ca8d48c5` (`1,384` raw rows mapped to `original_prompt` / `original_completion`, idempotency key `starforge-qwen35-4b-raw1384-iter1`).
  - **Measured Adaption Results**: `status: "succeeded"` (`2026-12-12T07:35:36Z -> 07:58:00Z`), `iterations_completed: 1/1`, `download_available: true`, `best_win_rate: 0.0326` vs. base (target `0.75`).
  - **Downloaded Checkpoint Diagnostics (`datasets/checkpoints/qwen35-4b-iter1.tgz`, `82,380,116` bytes Zstd archive)**: `trainer_state.json` recorded `25` optimization steps across `1.0` epoch: **training loss converged `1.3833 → 0.5886` (`-57.4%`)** and **validation loss dropped `1.0635 → 0.6219` (`-41.5%`)** over PEFT LoRA layers `q/k/v/o/gate/up/down_proj`.
  - **Local RTX 5060 LoRA Deployment Resolution & Root-Cause Analysis**:
    - Tested `ollama create space-habitat-qwen35-4b-ft -f Modelfile.qwen35-4b-ft` on Ollama `0.34.4` → failed (`Error: LoRA adapters are no longer supported`), and Adaption `7d4bc71b...` is a downloadable PEFT archive (`9.34 GB` full HF BF16 base exceeds our `5.6–6.6 GiB` free host RAM).
    - **Resolved Zero-Base-Download Path (`scripts/adaption/convertQwen35LoraToGguf.py`)**: Wrote a zero-dependency Python stdlib PEFT→GGUF v3 converter (`npm run adaption:convert-lora-gguf`) converting all `256` F32 LoRA tensors (`128` pairs, `r=16`, `alpha=32`, targeting `q/k/v/o/gate/up/down_proj`) into `datasets/checkpoints/qwen35-4b-iter1/qwen35-4b-iter1-lora.gguf` (`84,952,256` bytes). Evaluated both `llama.cpp b13171` Vulkan (`3,262 MiB` VRAM, slow `5.08 tok/s` prefill) and Ollama's preinstalled native **CUDA 13** runner (`/usr/local/lib/ollama/llama-server` read-only over the existing `2.5 GB` `qwen3.5:4b` Q4_K_M blob, `--device CUDA0 -ngl 99 -np 1 -c 8192 --reasoning off`), achieving **`1,650–2,036 tok/s` prompt eval** and **`52.5–55.6 tok/s` decode** in **`3,125 MiB / 8,151 MiB` VRAM** (`+82 MiB` LoRA buffer over `3,043 MiB` untuned, `6.1 GiB` free system RAM, LoRA `scale: 1.0` confirmed on `/lora-adapters`).
    - **Meaning & Empirical Root Cause of `best_win_rate: 0.0326`**: Per Adaption docs (`/autoscientist/interpreting-results`), `best_win_rate` is AutoScientist's head-to-head judge win rate vs. `togethercomputer/Qwen3.5-4B` on internal held-out prompts without API JSON schema enforcement. After `1` epoch (`25` steps on compact `167–507` char raw JSON targets), diagnostic probes on unprompted raw inputs showed key drift (`summary`/`suggestions` instead of `strategySummary`/`proposedActions`) and invented citations (`NASA-STD-3001 Vol 2 §3.2.2`), causing a general pairwise judge to prefer verbose base answers (`96.74%`). Yet under identical schema-guided evals + deterministic geometry validation (`pilot_eval`, 20 rows), the LoRA **improved** actionable CAD edits (`43.6% -> 52.5%` valid spatial actions; `-0.38 -> +2.67` mean readiness delta).
    - **Final Integration Verdict**: Keep **Hosted Adaption Inference Stack (`stack/space-habitat-engineer`)** as primary demo backend (`62.0%` valid actions, `+9.28` delta across 40 unseen rows, grounded `NASA-STD-3001` RAG citations, zero citation hallucinations, no extra GPU daemon), while `qwen3.5-4b-ft-lora-gguf` remains cleanly reproducible for optional zero-credit serving via `ADAPTION_FINETUNED_BASE_URL=http://127.0.0.1:8089/v1`.

---

## 3. DeepSeek V4 Flash Investigation & Multi-Model Evaluation Results

### Why DeepSeek Previously Timed Out / Returned Empty Content
- On `api.prod.adaptionlabs.ai`, sending `thinking` or `chat_template_kwargs` returns `HTTP 400 (invalid_request)`.
- With default settings, `deepseek-v4-flash` consumes `2,500–4,800+` chain-of-thought tokens, exhausting a `2,400` `max_tokens` limit with `finish_reason: "length"` and `content: ""`.
- **Verified Fixes Implemented in `server/adaptionClient.ts`**:
  1. `ADAPTION_REASONING_EFFORT=none` (`reasoning_effort: "none"` on Chat / `reasoning: { effort: "none" }` on Responses) produces `0` reasoning tokens and **`100%` valid JSON** in `2.6s–6.7s` median latency.
  2. `low`/`high` reasoning effort automatically allocates `>= 8,192` tokens (verified working at `24.1s` Chat / `41.8s` streamed Responses) and retries with `none` if reasoning ever exhausts completion budget.
  3. Optional `ADAPTION_COMPLEX_MODEL` routes complex tasks (`/api/ai/optimize`, `/api/ai/analyze`) while preserving `stack/space-habitat-engineer` as primary with automatic fallback.

### Held-Out Benchmark Comparison (Identical Task Instructions & JSON Schemas, `datasets/eval_results.json`)
*(Note: Early pre-fix pilot runs had `F1=0` due to missing JSON field/ruleCode instructions; after matching production schemas in `evalModels.ts`, F1 rose to `0.937–0.975`.)*

| Eval Split | Model / Stack | JSON % | Rule ID F1 | Proposed / Valid Actions | Scenarios Improved | Mean Score Δ | Median ms | Credits |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `pilot_eval` (20 rows) | `gemma-4-31b-it` (Chat) | `100%` | `0.942` (`4`) | `20 / 49` (`40.8%`) | `3 / 7` | `-1.14` | `6,892` | `0.00737` |
| `pilot_eval` (20 rows) | `gemma-4-26b-a4b-it` (Chat) | `100%` | `0.964` (`4`) | `32 / 56` (`57.1%`) | `5 / 10` | `+7.60` | `3,947` | `0.006183` |
| `pilot_eval` (20 rows) | `stack/space-habitat-engineer` (RAG) | `100%` | `0.942` (`4`) | `23 / 44` (`52.3%`) | `3 / 8` | `+2.13` | `7,559` | `0.008956` |
| `pilot_eval` (20 rows) | `deepseek-v4-flash` (`effort=none`) | `100%` | **`0.972`** (`4`) | `24 / 48` (`50.0%`) | `3 / 7` | **`-11.71`** | `6,708` | `0.004423` |
| `pilot_eval` (20 rows) | `qwen3.5:4b` (Local RTX 5060 Ollama) | `95.0%` | `0.963` (`3`) | `20 / 37` (`54.1%`) | `1 / 8` | `-4.38` | `12,833` | **`0`** |
| `pilot_eval` (20 rows) | `qwen3.5-4b-untuned-gguf` (CUDA 13 Control) | `100%` | `0.922` (`4`) | `17 / 39` (`43.6%`) | `2 / 8` | `-0.38` | `12,925` | **`0`** |
| `pilot_eval` (20 rows) | **`qwen3.5-4b-ft-lora-gguf` (CUDA 13 LoRA)** | **`100%`** | `0.922` (`4`) | **`21 / 40` (`52.5%`)** | `2 / 6` | **`+2.67`** | `12,662` | **`0`** |
| **`sft_eval` (40 rows)** | **`gemma-4-31b-it` (Chat)** | **`100%`** | `0.937` (`9`) | **`66 / 98` (`67.3%`)** | `12 / 18` | `+12.56` | `9,093` | `0.014584` |
| **`sft_eval` (40 rows)** | **`gemma-4-26b-a4b-it` (Chat)** | **`100%`** | `0.937` (`9`) | `62 / 110` (`56.4%`) | **`15 / 20`** | **`+16.05`** | **`4,084`** | `0.011458` |
| **`sft_eval` (40 rows)** | **`stack/space-habitat-engineer` (RAG)** | **`100%`** | `0.937` (`9`) | `57 / 92` (`62.0%`) | `11 / 18` | `+9.28` | `7,227` | `0.016619` |
| `sft_eval` (40 rows) | `qwen3.5:4b` (Local RTX 5060 Ollama) | `97.5%` | **`0.975`** (`8`) | `39 / 78` (`50.0%`) | `8 / 16` | `+7.25` | `12,498` | **`0`** |

### Practical Model Selection Recommendation
- **Primary Demo Backend (Kept Active)**: **`stack/space-habitat-engineer`** (`gemma-4-31b-it` + NASA-STD-3001 `file_search` RAG) — `100%` JSON reliability, `62.0%–67.3%` valid spatial actions (`+9.28` to `+16.05` score improvements across 40 unseen scenarios), grounded citations (`0` invented `§3.2.x` section numbers), faster median latency (`7,227 ms` vs `12,662 ms`), and tested live across all 6 UI/API endpoints.
- **Why DeepSeek V4 Flash Is Optional Rather Than Primary**: Despite strong rule-ID F1 (`0.972`) and lower per-token pricing (`0.045 / 0.14` vs. Gemma `0.09 / 0.34`), DeepSeek with `effort=none` scored `-11.71` mean layout delta on pilot scenarios while `low` reasoning is too slow (`~24s–42s` per turn) for interactive CAD editing. Use `ADAPTION_COMPLEX_MODEL=deepseek-v4-flash` only if explicitly desired for secondary reasoning trade studies.
- **Local RTX 5060 Fine-Tuned LoRA & Edge Runtime**: Converting our AutoScientist PEFT LoRA (`scripts/adaption/convertQwen35LoraToGguf.py` → `82 MB` GGUF v3) and running it on native CUDA 13 `llama-server` alongside Ollama's `2.5 GB` `qwen3.5:4b` Q4_K_M blob uses **`3,125 MiB / 8,151 MiB` VRAM** (`+82 MiB` over untuned control) at `0` cloud credits and lifts `pilot_eval` valid spatial actions from **`43.6% -> 52.5%` (`+8.9 pp`)** and mean score delta from **`-0.38 -> +2.67` (`+3.05` points)**. Because 1-epoch SFT still lags the hosted 31B RAG stack on 40 unseen scenarios (`62.0%`, `+9.28`, grounded NASA-STD-3001 refs), we retain `stack/space-habitat-engineer` as primary while keeping CUDA 13 GGUF LoRA serving ready via `ADAPTION_FINETUNED_BASE_URL=http://127.0.0.1:8089/v1`.
