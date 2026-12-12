# Space Habitat Studio — Adaption AI Spacecraft Habitability CAD Platform

Interactive **NASA-STD-3001** Space Habitat Interior Layout CAD, **A* Emergency Egress Pathfinder**, **Constraint-Guided Auto-Optimizer**, **Live NOAA GOES Solar-Flare Stress Test Studio**, and **Adaption AI Engineering Copilot**.

> **Design Notice**: Readiness scores (`0–100`) and Adaption AI insights are preliminary engineering trade-study aids—not formal NASA human-rating or flight certification.

## Key Capabilities
- **Frosted-Silver 2D CAD & SpaceX/ISS-Inspired 3D Walkthrough**: `0.25m` grid snap, 60fps drag-and-drop, 1–3 multi-deck floorplans with open 3D vertical transfer hatch, Live 3D Corner PiP, Right-click Point A → Left-click Point B custom A* path walkthrough, What-If Drills (`Hull Breach`, `ECLSS Failure`, `SPE`), 24h Crew Schedule, and Custom Module Builder.
- **Real-Time NASA-STD-3001 Vol 2 & HIDH Rule Engine**: Evaluates Net Habitable Volume (`NHV/crew`), sleep acoustics (`<= 50 dBA`) + inter-deck vibration coupling, `>= 3.0m` bio-isolation, `>= 1.0m` A* emergency corridors, `>= 108 lux` lighting + circadian buffers, `0g` local-vertical orientation, IMV CO₂ airflow, and TransHab `H₂O` water-wall shielding.
- **Adaption AI Engineering Integration (`feature/adaption-ai-integration`)**:
  - **AI Design Copilot**: Answers context-aware engineering questions grounded in live room coordinates, volumes, dBA levels, and violations, with **Highlight** + **1-click Validated Fix** + **Undo**.
  - **AI Safety & Privacy Audit**: Combines `Verified Rule` findings with `Engineering Assumption` and `AI Advice` provenance badges.
  - **AI-Assisted Hybrid Optimization**: Combines Adaption strategic re-zoning with deterministic Simulated Annealing (`autoOptimizeLayout`), full diff preview, and **Accept / Reject / Undo / Compare**.
  - **Natural Language Habitat Synthesis**: Converts mission prompts into validated multi-deck habitats (and asks clarifying questions instead of silently inventing missing crew/duration/gravity constraints).
  - **Custom Adaption Dataset, Training & Evaluation Pipeline**: Deterministically labeled, deduplicated, zero-leakage JSONL generator (`>= 1,000` SFT rows) + `adaptionPipeline.mjs` + held-out `evalModels.ts`.

## Local Setup (Single-Command Full Stack)

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure Adaption AI credentials (optional — app runs offline without it)**:
   ```bash
   cp .env.example .env
   # Set ADAPTION_API_KEY=pt_live_... inside .env (never prefix secrets with VITE_)
   ```
   Create a private API key at `https://adaptionlabs.ai/app/settings?tab=api_keys`.
3. **Run Frontend + Secure AI Proxy together**:
   ```bash
   npm run dev:full
   ```
   - Frontend opens on `http://localhost:5173/` (proxies `/api/*` to `http://127.0.0.1:8787`).
   - Static frontend-only mode (`npm run dev`) continues working smoothly even when the backend or Adaption service is unavailable.

## Dataset Generation, Verification & Tests
```bash
npm run adaption:generate-dataset   # Generate pilot & ≥1000-row SFT datasets with 0 train/eval leakage
npm run typecheck                   # Typecheck frontend, shared engines, server, and pipeline scripts
npm test                            # Run all unit, security, API, dataset, and workflow tests
npm run build                       # Build production static bundle (dist/)
node scripts/adaption/adaptionPipeline.mjs status   # Verify live Adaption API connectivity
```

## Documentation
- [Architecture & Deployment Guide](docs/ARCHITECTURE_AND_DEPLOYMENT.md)
- [Adaption Integration & Credit Report](docs/ADAPTION_INTEGRATION_AND_CREDITS.md)
- [Engineering References](docs/ENGINEERING_REFERENCES.md)
- [Hackathon Pitch & Demo Script](docs/HACKATHON_PITCH_AND_DEMO.md)
- [GitHub History Audit](docs/GITHUB_HISTORY_AUDIT.md)
- [Task Tracker](docs/TASK_TRACKER.md)

## Controlled publication provenance

This is sanitized Stage 4, the initial secure AI backend and Adaption workflow integration, published as a child of sanitized Stage 3 in a private repository. It reflects source checkpoint 6650eba from 2026-12-11, including its initial synthetic datasets; later dataset corrections, hosted-stack integration, completed training and evaluation results belong to later publication stages. Source documentation is historical checkpoint material, not a claim that the already completed application is unfinished. See PUBLICATION_PROVENANCE.md.

Real credentials, local environments, model artifacts and recovery archives are not included. A hosted deployment and live paid inference are not part of this publication operation.
