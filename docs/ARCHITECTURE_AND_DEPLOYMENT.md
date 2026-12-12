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
    AdaptionClient["Adaption REST Client (Bearer ADAPTION_API_KEY)"]
  end

  subgraph Adaption["Adaption Cloud (api.prod.adaptionlabs.ai)"]
    Models["Hosted / Responses Stack / AutoScientist LoRA"]
    Datasets["Adaptive Data & AutoScientist Training"]
  end

  UI <--> DetEngine
  UI <--> LocalStore
  CopilotUI -->|"JSON over /api/ai/*"| Guard
  Guard --> AdaptionClient
  AdaptionClient -->|"HTTPS Bearer ADAPTION_API_KEY (Server Env Only)"| Models
  Models -->|"Untrusted JSON"| Validator
  Validator -->|"Validated Coordinates + Real Delta Scores"| CopilotUI
  DetEngine -.->|"Zero-Leakage Synthetic Labeling"| Datasets
```

## Clear Boundary Between Frontend, Backend, and Adaption AI
1. **Browser Frontend (`src/`)**: Owns interactive 2D/3D CAD editing, Zustand state, `localStorage` persistence (`shs_carbon4_snapshots_v1` & `shs_frosted_live_workspace_v1`), A* egress pathfinding, deterministic NASA-STD-3001 scoring, Auto-Optimize solver, Solar Storm stress test, and offline fallbacks. Never receives or bundles `ADAPTION_API_KEY`.
2. **Backend Proxy (`server/`)**: Holds `ADAPTION_API_KEY` strictly in server-side `.env`, validates inputs with `zod`, restricts CORS via `ALLOWED_ORIGINS`, enforces `256 KB` payload limits, enforces per-IP sliding-window rate limits (`429`), enforces daily credit budget caps, handles upstream timeouts (`504`), and runs `validateAndSimulateAiAction()` before returning ANY AI-proposed edit to the client.
3. **Training & Evaluation Pipeline (`scripts/adaption/`)**: Uses the exact deterministic validation & optimization engines to generate deduplicated, group-split JSONL datasets (`pilot_train.jsonl`, `pilot_eval.jsonl`, `sft_train.jsonl`, `sft_eval.jsonl`) and drives Adaption's Adaptive Data (`upload`, `adapt`, `invent`, `retrieval-index`) and AutoScientist (`train`, `train-status`, `download`) APIs.

---

## GitHub Pages Compatibility & Backend Hosting Options

Because **GitHub Pages** serves static files only (`base: './'` builds cleanly to `dist/`), it cannot execute `server/index.ts` or hold secret `ADAPTION_API_KEY` environment variables.

### Recommended Split Architecture
1. **Static Frontend on GitHub Pages**:
   - Set `VITE_API_BASE_URL=https://<your-backend-host>` (public URL ONLY—never put API keys in `VITE_*`) during `npm run build` so the static frontend calls your hosted backend over HTTPS.
   - If built **without** `VITE_API_BASE_URL` on GitHub Pages, AI panels transparently report `"AI Backend Unavailable / Static Mode"`, while **100% of deterministic CAD, 2D/3D editing, NASA-STD-3001 rules, A* pathfinding, Auto-Optimize, Apply Fix, Compare, and Solar Storm features continue working offline in the browser**.
2. **Free / Low-Cost Backend Hosting Options** *(documented only; nothing purchased or deployed automatically)*:
   - **Render (Free Web Service tier)**: Connect repo, build command `npm install`, start command `npm run server:start`, set `HOST=0.0.0.0`, `ADAPTION_API_KEY=...`, `ALLOWED_ORIGINS=https://<user>.github.io`. Note: free tier spins down after ~15 minutes idle (first cold request takes ~30s).
   - **Fly.io (Free/Pay-as-you-go Micro-VM)**: Lightweight Node runtime near user region, low cold-start latency, env secrets via `fly secrets set ADAPTION_API_KEY=...`.
   - **Railway (Hobby / Free trial credit)**: Zero-config Node/TypeScript service with instant HTTPS URL and per-env secret management.
   - **Local Tunnel for Live Hackathon Demo (Zero Cost)**: Keep `npm run dev:full` on your laptop or expose port `8787` temporarily via `cloudflared tunnel --url http://127.0.0.1:8787` during judging while keeping `ADAPTION_API_KEY` 100% local.
