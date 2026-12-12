# Space Habitat Studio — Adaption AI Spacecraft Habitability CAD Platform

Interactive **NASA-STD-3001** Space Habitat Interior Layout CAD, **A* Emergency Egress Pathfinder**, **Constraint-Guided Auto-Optimizer**, **Live NOAA GOES Solar-Flare Stress Test Studio**, and **Adaption AI Engineering Copilot**.

> **Design Notice**: Readiness scores (`0–100`) and Adaption AI insights are preliminary engineering trade-study aids—not formal NASA human-rating or flight certification.

## Key Capabilities
- **Budget & Materials Full-Habitat Synthesizer (`Budget Build`)**: Deterministically synthesizes a complete spacecraft or surface habitat (footprint shape & dimensions, deck count, outer pressure-shell material, interior rack/acoustic partition material, radiation shielding system, launch vehicle architecture, explicit ECLSS & consumables reserves, optimized room layout, and itemized Bill of Materials & USD cost model) tailored to a target USD budget—with honest infeasibility detection when a budget cannot meet required crew volume or life-support mass.
- **Editable Measurements, Custom Shapes & Multi-Deck Floorplan (Feature 1)**: Precision outer-boundary editor supporting Rectangle, Rounded Rectangle, Circle/Dome, Ellipse, Regular Polygon, L-Shape, T-Shape, and freeform concave `Clipper2` polygons with internal exclusion holes, full-footprint containment validation, preview-before-apply collision reports, 60fps `0.25m` grid drag-and-drop, and 1–5 deck 3D extrusion.
- **Mission Resources & Endurance Accounting (Feature 2)**: Independent deterministic accounting of O₂, CO₂ removal, potable/hygiene water recovery & wastewater collection efficiency, dry food solids, planned outages, and resupply events using `NASA NTRS 20160005782` Table 1 study assumptions—kept cleanly separate from layout geometry scores.
- **Frosted-Silver 2D CAD & SpaceX/ISS-Inspired 3D Walkthrough**: Live 3D Corner PiP with material-matched exterior shells, Right-click Point A → Left-click Point B custom A* path walkthrough, What-If Drills (`Hull Breach`, `ECLSS Failure`, `SPE`), 24h Crew Schedule, and Custom Module Builder.
- **Real-Time NASA-STD-3001 Vol 2 & HIDH Rule Engine**: Evaluates Net Habitable Volume (`NHV/crew`), sleep acoustics (`<= 50 dBA`) + material attenuation + inter-deck vibration coupling, `>= 3.0m` bio-isolation, `>= 1.0m` A* emergency corridors, `>= 108 lux` lighting + circadian buffers, `0g` local-vertical orientation, IMV CO₂ airflow, and GOES SPE shielding.
- **Adaption AI Inference Stack + Hard-Constraint Validator (`feature/adaption-ai-integration`)**:
  - **Hosted RAG Stack (`stack/space-habitat-engineer`)**: Calls Adaption `/api/v1/responses` with `gemma-4-31b-it` + `file_search` over indexed `NASA-STD-3001` references (`0cf493d8-2420-421e-bbc6-8bf146cda15b`), plus optional `ADAPTION_COMPLEX_MODEL` multi-model routing (`deepseek-v4-flash` / `gemma-4-31b-it`) with automatic fallback and `ADAPTION_REASONING_EFFORT` control (`none`/`low`/`high`).
  - **4 Validated Copilot Workflows**: **AI Design Copilot** (1-click **Apply Fix** + **Undo**), **Safety & Privacy Audit** (`Verified Rule` vs. `Eng. Assumption` vs. `AI Advice`), **AI Hybrid Optimizer** (AI strategy + deterministic Simulated Annealing + diff + undo), and **NL Habitat Generator** (refuses to silently invent missing crew/duration/gravity inputs).
  - **Local Edge Option (0 Credits)**: Tested on NVIDIA RTX 5060 (8 GB VRAM) via Ollama `qwen3.5:4b` (`97.5%` JSON reliability, `0.975` rule F1 on `40` rows) AND native CUDA 13 `llama-server --lora` using our PEFT→GGUF v3 converter (`npm run adaption:convert-lora-gguf` → `3,125 MiB` VRAM, lifting `pilot_eval` valid spatial actions `43.6% -> 52.5%` and score delta `-0.38 -> +2.67`).
  - **Custom Adaption Dataset, Training & Evaluation Pipeline**: `1,612` zero-leakage SFT rows (`1,384` train / `228` eval), 200-row Pilot Adaptive Data (`Grade B -> A`, `+83.9%` completion quality), completed `Qwen/Qwen3.5-4B` AutoScientist LoRA SFT run (`7d4bc71b-ed5f-4750-a001-e1f20c6b591e`, loss `1.3833 -> 0.5886`, eval loss `1.0635 -> 0.6219`), and identical-schema held-out benchmark suite (`evalModels.ts`).

## Local Setup (Single-Command Full Stack)

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure server `.env` (optional — offline CAD works without it)**:
   ```bash
   cp .env.example .env
   # Set ADAPTION_API_KEY=pt_live_... inside .env (never prefix secrets with VITE_)
   # Active stack: ADAPTION_STACK_SLUG=space-habitat-engineer
   # Knowledge index: ADAPTION_RETRIEVAL_DATASET_IDS=0cf493d8-2420-421e-bbc6-8bf146cda15b
   ```
3. **Run Frontend + Secure AI Proxy together**:
   ```bash
   npm run dev:full
   ```
   - Frontend opens on `http://localhost:5173/` (proxies `/api/*` to `http://127.0.0.1:8787`).
   - Static frontend-only mode (`npm run dev`) continues working smoothly even when the backend or Adaption service is unavailable.

## Verification, Datasets & Live Checks
```bash
npm run typecheck                   # Typecheck frontend, shared engines, server, and pipeline scripts
npm test                            # Run all 58 unit, geometry, resources, budget/BOM, AI reliability & security tests
npm run build                       # Build production static bundle (dist/)
node scripts/adaption/adaptionPipeline.mjs account-check   # Check live models, datasets & remaining credits
npx tsx scripts/adaption/verifyLiveEndpoints.ts            # Verify all 6 /api/ai/* endpoints live
npm run adaption:prepare-finetuned -- datasets/checkpoints/<id>.tgz   # Unpack AutoScientist PEFT LoRA checkpoint
npm run adaption:convert-lora-gguf                                   # Convert PEFT LoRA safetensors to GGUF v3 adapter
```

## Documentation
- [Architecture & Deployment Guide](docs/ARCHITECTURE_AND_DEPLOYMENT.md)
- [Adaption Integration & Credit Report](docs/ADAPTION_INTEGRATION_AND_CREDITS.md)
- [Engineering References](docs/ENGINEERING_REFERENCES.md)
- [Hackathon Pitch & Demo Script](docs/HACKATHON_PITCH_AND_DEMO.md)
- [GitHub History Audit](docs/GITHUB_HISTORY_AUDIT.md)
- [Task Tracker](docs/TASK_TRACKER.md)
