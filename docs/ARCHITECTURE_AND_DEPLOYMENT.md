# Technical Architecture & Deployment Guide

## System Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (React 19 + Vite 6 + Three.js + Zustand)"]
    UI["2D SVG CAD + 3D WebGL Cabin + Compare"]
    CopilotUI["AI Copilot / Safety / AI Optimize / NL Generate UI"]
    DetEngine["Deterministic Engine (NASA-STD-3001 Rules, A* Egress, Auto-Optimize)"]
    LocalStore[("localStorage (Layouts & Snapshots)")]
  end

  subgraph Backend["Secure AI Proxy (Express + TypeScript, 127.0.0.1:8787)"]
    Guard["CORS + 256KB Limit + 20 req/min Rate Limit + Credit Cap"]
    Validator["Zod + Geometry & Overlap Action Validator"]
    AdaptionClient["Adaption REST Client (Stack RAG / Complex Router + Fallback)"]
  end

  subgraph Adaption["Adaption Cloud or Local Edge Runtime"]
    Models["stack/space-habitat-engineer (/api/v1/responses + file_search)\n+ Gemma / DeepSeek V4 Flash Hosted Models"]
    Datasets["Adaptive Data + AutoScientist Qwen3.5-4B LoRA Pipeline"]
    LocalGpu["Optional Local RTX 5060 CUDA 13 GGUF LoRA / Ollama\n(qwen3.5-4b-ft-lora-gguf: 3,125 MiB VRAM)"]
  end

  UI <--> DetEngine
  UI <--> LocalStore
  CopilotUI -->|"JSON over /api/ai/*"| Guard
  Guard --> AdaptionClient
  AdaptionClient -->|"HTTPS Bearer ADAPTION_API_KEY (Server Env Only)"| Models
  AdaptionClient -.->|"Zero-Credit Edge Option (ADAPTION_FINETUNED_BASE_URL)"| LocalGpu
  Models -->|"Untrusted JSON"| Validator
  Validator -->|"Validated Coordinates + Real Delta Scores"| CopilotUI
  DetEngine -.->|"Zero-Leakage Synthetic Labeling"| Datasets
```

## Clear Boundary Between Frontend, Backend, and Adaption AI
1. **Browser Frontend (`src/`)**: Owns interactive 2D/3D CAD editing, Zustand state, `localStorage` persistence (`shs_carbon4_snapshots_v1` & `shs_frosted_live_workspace_v1`), A* egress pathfinding, deterministic NASA-STD-3001 scoring, Auto-Optimize solver, Solar Storm stress test, and offline fallbacks. Never receives or bundles `ADAPTION_API_KEY`.
2. **Backend Proxy (`server/`)**: Holds `ADAPTION_API_KEY` strictly in server-side `.env`, validates inputs with `zod` (including case-insensitive severity normalization and blank-history sanitization), restricts CORS via `ALLOWED_ORIGINS`, enforces `256 KB` payload limits, enforces per-IP sliding-window rate limits (`429`), enforces daily credit budget caps, routes through Adaption Inference Stack `/api/v1/responses` (`file_search` on `0cf493d8-2420-421e-bbc6-8bf146cda15b`), supports `ADAPTION_REASONING_EFFORT` (`none`/`low`/`high`) and optional `ADAPTION_COMPLEX_MODEL` with automatic fallback, and runs `validateAndSimulateAiAction()` before returning ANY AI-proposed edit.
3. **Training, Evaluation & Edge Deployment (`scripts/adaption/`)**: Uses deterministic validation & optimization engines to generate deduplicated, zero-leakage JSONL datasets (`pilot_*`, `sft_*`, plus `nasa_std_3001_kb.jsonl`), drives Adaption's Adaptive Data (`upload`, `adapt`, `retrieval-index`), Stacks, and AutoScientist (`train`, `train-status`, `train-cancel`, `download`) APIs, converts downloaded PEFT LoRA weights (`adapter_model.safetensors`) directly to GGUF v3 via `convertQwen35LoraToGguf.py`, and supports zero-credit RTX 5060 quantized inference on Ollama or native CUDA 13 `llama-server --lora` (`3,125 MiB / 8,151 MiB` VRAM, `~54 tok/s`, while retaining Hosted `stack/space-habitat-engineer` as primary).

---

## GitHub Pages Compatibility & Backend Hosting Options

Because **GitHub Pages** serves static files only (`base: './'` builds cleanly to `dist/`), it cannot execute `server/index.ts` or hold secret `ADAPTION_API_KEY` environment variables.

### Recommended Split Architecture
1. **Static Frontend on GitHub Pages**:
   - Set `VITE_API_BASE_URL=https://<your-backend-host>` (public URL ONLY—never put API keys in `VITE_*`) during `npm run build` so the static frontend calls your hosted backend over HTTPS.
   - If built **without** `VITE_API_BASE_URL` on GitHub Pages, AI panels transparently report `"AI Backend Unavailable / Static Mode"`, while **100% of deterministic CAD, 2D/3D editing, NASA-STD-3001 rules, A* pathfinding, Auto-Optimize, Apply Fix, Compare, and Solar Storm features continue working offline in the browser**.
2. **Free / Low-Cost Backend Hosting Options** *(documented only; nothing purchased or deployed automatically)*:
   - **Render (Free Web Service tier)**: Connect repo, build command `npm install`, start command `npm run server:start`, set `HOST=0.0.0.0`, `ADAPTION_API_KEY=...`, `ADAPTION_STACK_SLUG=space-habitat-engineer`, `ADAPTION_RETRIEVAL_DATASET_IDS=0cf493d8-2420-421e-bbc6-8bf146cda15b`, `ALLOWED_ORIGINS=https://<user>.github.io`. Free tier spins down after ~15 minutes idle.
   - **Fly.io / Railway**: Lightweight Node/TypeScript container with env secrets and instant HTTPS endpoint.
   - **Local Full-Stack / Tunnel for Live Hackathon Demo (Zero Cost)**: Keep `npm run dev:full` running on localhost (`:5173` + `:8787`) or expose port `8787` temporarily via `cloudflared tunnel --url http://127.0.0.1:8787` during judging while keeping `ADAPTION_API_KEY` 100% local.
