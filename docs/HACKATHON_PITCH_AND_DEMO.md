> Historical Stage 4 checkpoint (original source commit 6650eba, 2026-12-11). Statements below about credential availability, live inference, training, credits and GitHub state describe that checkpoint. The full application was subsequently completed; later work is outside this publication stage. See PUBLICATION_PROVENANCE.md.

# StarForge 2026 — Pitch, Demo Script & Feature Matrix

## 3-Minute Hackathon Pitch

> **"Designing a deep-space habitat isn't drawing floorplans — it's balancing life-support survival math under tight mass budgets."**
>
> One misplaced exercise rack beside crew quarters causes chronic sleep deprivation; putting hygiene within 3 meters of the galley creates a biological hazard; blocking a single aisle cuts off emergency evacuation.
>
> **Space Habitat Studio × Adaption AI** pairs a real-time 2D/3D aerospace CAD workspace and deterministic **NASA-STD-3001** physics engine with **Adaption AI** — and critically, we treat every AI output as **untrusted** until our independent validator simulates exact hull containment, collision checks, 0.25m A* egress paths, and true score deltas.
>
> Why **Adaption**? Instead of bolting on a generic chatbot wrapper, we built a reproducible **domain-specialized dataset pipeline** from our deterministic NASA-STD-3001 engine — zero duplicates, zero train/eval leakage, `>=1,000` structured instruction rows covering orbital `0g`, lunar `1/6g`, and Martian `3/8g` multi-deck hulls — ready for Adaptive Data augmentation and **AutoScientist** SFT fine-tuning, plus a held-out evaluation benchmark measuring F1, JSON reliability, and validator approval rate.
>
> Inside the editor, designers get four cohesive AI workflows on top of instant offline CAD: an **AI Design Copilot** that inspects real decibel/distance/NHV telemetry and proposes 1-click verified fixes, a **Safety & Privacy Audit** distinguishing verified rules from engineering assumptions, **AI-Guided Hybrid Optimization** with full before-and-after diff previews and undo, and **Natural Language Habitat Synthesis** that refuses to guess missing crew/duration/gravity requirements cleanly. And if the AI server goes dark, 100% of 2D/3D CAD, A* egress, Auto-Optimize, and NOAA solar-storm stress testing still runs offline on GitHub Pages.

---

## Live Demo Script (~2.5 Minutes)
1. **Show Baseline Hazards (`0:00–0:35`)**: Open `Cramped Faulty Baseline (Demo)` (`27/100`), switch to right-panel **Audit**, point out the red acoustic (`70.9 dBA`), hygiene (`0.3m`), and blocked A* egress overlays + Live 3D Corner PiP.
2. **Switch to AI Copilot (`0:35–1:05`)**: Click `AI Copilot` in top bar -> click *"Why is my compliance score low?"* -> highlight affected zones directly on 2D canvas -> show **Apply Verified Fix** card + **Undo**.
3. **Deep Safety + Privacy (`1:05–1:25`)**: Click `Safety` sub-tab -> point out provenance pills (`Verified Rule` vs `Eng. Assumption` vs `AI Advice`) + non-certification disclaimer.
4. **AI Optimize Hybrid Preview -> Compare (`1:25–2:00`)**: Click `AI Opt` -> run `AI Optimize` -> show Before vs After score delta, exact coordinate/deck moves, resolved vs remaining rules -> click **Accept & Save Compare** -> click **Open Compare →** showing side-by-side 2D/3D Diff, footprint utilization, and **AI Trade-Study Narrative**.
5. **Natural Language Generator & 3D Walk (`2:00–2:30`)**: Switch to `Generate` sub-tab, type 3-deck Mars mission for 6 astronauts (180 days), load candidate, switch Deck `1/2/3`, click **Expand 3D**, walk A→B through open transfer hatch.

---

## Implemented Features vs. Pending Live Key Items

### Implemented & Verified Locally
- Frosted-silver 2D/3D CAD studio, 60fps drag/resize, multi-deck (`1–3` decks) state persistence, `R`/`Del`/`Ctrl+Z`/`Ctrl+Y`/`WASD` controls, A* egress + `Point A -> Point B` custom walk, What-If Drills, 24h Crew Schedule, Custom Zone Builder, NOAA GOES X10 Solar Storm stress test.
- Independent AI Action Validator (`src/engine/aiActionValidator.ts`) + schema/geometry/collision/lock rejection.
- Secure Express + TypeScript backend (`server/`) with server-only `.env`, CORS, 256KB body cap, per-IP rate limiting, timeout handling, secret redaction, daily credit budget tracker, and strict schema parsing.
- 4 frontend AI panels (`Copilot`, `Safety`, `AI Opt`, `Generate`) + enhanced `CompareView` layout diff & AI narrative button + instant offline graceful degradation.
- Reproducible zero-leakage Adaption dataset generator (`pilot_train.jsonl`, `pilot_eval.jsonl`, `sft_train.jsonl`, `sft_eval.jsonl`), Adaption v0.1.40 CLI (`adaptionPipeline.mjs`), and held-out evaluation suite (`evalModels.ts`).

### Blocked / Pending User Intervention
- **Live Adaption Cloud Inference & AutoScientist Training Execution**: Requires setting your personal StarForge `ADAPTION_API_KEY` (`pt_live_...`) in `.env` and approving credit spend. No fake AI outputs or fabricated evaluation metrics are generated in the meantime.
