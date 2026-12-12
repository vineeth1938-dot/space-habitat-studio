# StarForge 2026 — Pitch, Demo Runbook & Evidence Matrix

## Pre-Hackathon Baseline vs. StarForge 2026 Hackathon Work
To keep engineering provenance completely transparent:
- **Pre-Hackathon Baseline (`da838ad..392aeed`, preserved in tag `backup-v1` & `SPACE_HABITAT_BACKUP_0_PRE_ADAPTION`)**: Core React 19 / Three.js 2D+3D habitat CAD workspace, `0.25m` grid & A* egress engine, `NASA-STD-3001` deterministic rule scorer, 1–3 deck layout support, Simulated Annealing `autoOptimizeLayout`, What-If failure drills, 24h Crew Schedule, Custom Zone Builder, NOAA GOES solar storm mode, and Compare view (`18` baseline unit tests).
- **StarForge 2026 Hackathon Build (`feature/adaption-ai-integration`, `6650eba..HEAD`)**: Secure Express + TypeScript AI proxy (`server/`), independent geometry/collision action validator (`aiActionValidator.ts`), live Adaption Inference Stack (`stack/space-habitat-engineer`) with `file_search` RAG over an indexed `NASA-STD-3001` knowledge base (`0cf493d8-2420-421e-bbc6-8bf146cda15b`), `1,612`-row zero-leakage SFT dataset + 200-row Adaptive Data improvement (`Grade B -> A`, `+83.9%` completion quality), completed AutoScientist LoRA SFT run on `Qwen/Qwen3.5-4B` (`7d4bc71b-ed5f-4750-a001-e1f20c6b591e`, training loss `1.3833 -> 0.5886`, eval loss `1.0635 -> 0.6219`, converted `82 MB` GGUF v3 LoRA verified on RTX 5060 CUDA 13 at `3,125 MiB` VRAM lifting `pilot_eval` valid actions `43.6% -> 52.5%` and score delta `-0.38 -> +2.67`), systematic multi-model benchmark (`Gemma 4 31B/26B`, `Stack RAG`, `DeepSeek V4 Flash`, local RTX 5060 CUDA 13 LoRA vs. Untuned), interactive AI Copilot / Safety / AI Opt / NL Generator UI, multi-viewport (`1440×900` & `1280×768`) polish, and `36` passing tests.

---

## 3-Minute Hackathon Pitch & Slide Outline

> **"Designing a deep-space habitat isn't drawing floorplans — it's balancing life-support survival math under tight mass budgets."**
>
> One misplaced exercise rack beside crew quarters causes chronic sleep deprivation; putting hygiene within 3 meters of the galley creates a biological hazard; blocking a single aisle cuts off emergency evacuation.
>
> **Space Habitat Studio × Adaption AI** pairs a real-time 2D/3D aerospace CAD workspace and deterministic **NASA-STD-3001** physics engine with an **Adaption Inference Stack** (`stack/space-habitat-engineer`, backed by `gemma-4-31b-it` and `file_search` RAG over our indexed NASA-STD-3001 reference KB). Crucially, we treat **every AI suggestion as untrusted** until our validator simulates hull boundaries, collision checks, `0.25m` A* egress paths, and true score deltas — rejecting invalid moves (~33%–50% of raw LLM spatial proposals in zero-shot benchmarking!) before they ever touch the floorplan.
>
> Why **Adaption**? We executed the full Adaption workflow end-to-end under strict credit accountability (`1,247.87 / 1,250.00` credits remaining):
> 1. **Zero-Leakage Dataset & Adaptive Data**: `403` scenarios / `1,612` rows + `200`-row Adaptive Data run (`Grade B -> A`, completion quality `5.42 -> 9.97`, `+83.9%`).
> 2. **Inference Stack RAG + Multi-Model Router**: Active `stack/space-habitat-engineer` + optional `ADAPTION_COMPLEX_MODEL` with automatic fallback (`deepseek-v4-flash` root-cause fixed via `reasoning_effort: "none"`).
> 3. **AutoScientist Custom LoRA Training + Local CUDA 13 Validation**: Completed `Qwen/Qwen3.5-4B` LoRA SFT (`7d4bc71b-ed5f-4750-a001-e1f20c6b591e`, loss `1.3833 -> 0.5886`, eval loss `1.0635 -> 0.6219`), bypassed Ollama `0.34.4`'s Modelfile `ADAPTER` removal via our zero-dependency PEFT→GGUF v3 converter (`3,125 MiB` VRAM, `54.8 tok/s` on RTX 5060 CUDA 13), proved why `best_win_rate: 0.0326` reflected raw-prompt preference judging rather than spatial engineering failure (`pilot_eval` valid actions improved `43.6% -> 52.5%` and mean score delta rose `-0.38 -> +2.67` vs. identical untuned control!), and kept the highest-scoring `stack/space-habitat-engineer` active as primary based on evidence.
>
> *(Note: Readiness scores and AI insights are early-stage engineering trade-study aids — not formal NASA human-rating or flight certification.)*

### Suggested 5-Slide Pitch Deck Structure
1. **The Problem**: Deep-space habitat trade studies fail silently when spatial tools ignore sleep acoustics (`<= 50 dBA`), bio-isolation (`>= 3.0m`), A* egress paths, and NHV/mass trade-offs.
2. **System Architecture**: React/Three.js + Deterministic Rule Engine <-> Secure Node/Express Guardrail Proxy (`aiActionValidator`) <-> Adaption Stack RAG (`0cf493d8...`) + AutoScientist + Offline Static Fallback.
3. **Why Validation Matters (Empirical Proof)**: Across `40` unseen scenarios (`sft_eval`), even frontier models achieve `0.937–0.975` rule-ID F1 while `32.7%–50.0%` of raw geometric moves fail physical bounds/overlap checks — catching bad moves makes AI safe to use in CAD.
4. **Full Adaption Ecosystem Usage**: Adaptive Data (`Grade B -> A`), Knowledge Retrieval Stack (`file_search`), AutoScientist LoRA training (`7d4bc71b...`, loss `-57.4%`), and DeepSeek vs. Gemma vs. RTX 5060 `qwen3.5:4b` trade-offs (`99.8%` credits still preserved).
5. **Live Demo & Impact**: `27/100` cramped hazards -> verified `100/100` multi-deck layout -> side-by-side Compare + 3D walkthrough -> static offline resilience.

---

## Repeatable Live Demonstration Scenario (~2.5 Minutes)
**Pre-Demo Check**: Start with `npm run dev:full` (`http://localhost:5173/`). Ensure preset is `Cramped Faulty Baseline (Demo)` (`27/100`) and right panel is open. (If venue Wi-Fi drops, every 2D/3D, Auto-Optimize, Drill, Compare, and Solar Storm step still works 100% offline.)

1. **Step 1 — Expose Baseline Life-Support Hazards (`0:00–0:35`)**:
   - Point out `27/100 Hazardous` badge (`5 Crit • 4 Warn • 1 Pass`) on `Cramped Faulty Baseline (Demo)`, blocked red A* corridor, acoustic overlap (`70.9 dBA`), hygiene-galley contamination (`0.3m`), and the Live 3D Corner PiP in bottom-right.
   - Right-click near left bulkhead (`Point A`) and left-click opposite bulkhead (`Point B`) to trace a live custom A* path, then click `Reset A/B • Default Egress`.
2. **Step 2 — Multi-Turn AI Copilot + Independent Validator (`0:35–1:10`)**:
   - Click **AI Copilot** in the TopBar (`Adaption Ready (stack/space-habitat-engineer)`).
   - Click `"Why is my compliance score low?"` -> wait for live grounded findings referencing `NASA-STD-3001` sections, click **Highlight** on an affected room, and point out how `Rejected Invalid AI Suggestion` blocks overlapping coordinates safely.
   - Follow up `"Where should I move the Exercise bay?"` -> click **Apply Fix** on the verified fix card (`27 → 100`!), then click **Undo** (`100 → 27`) to prove full reversibility.
3. **Step 3 — Safety Audit & AI-Assisted Optimization (`1:10–1:45`)**:
   - Click **Safety** sub-tab -> point out `Verified Rule` vs. `AI Advice` provenance badges + non-certification disclaimer.
   - Switch to **AI Opt** -> click **Run AI Optimize** -> inspect Before (`27`) vs. After (`100`) score delta and exact coordinate changes -> click **Accept & Save Compare**.
4. **Step 4 — Side-by-Side Compare Trade Study (`1:45–2:10`)**:
   - Click **Compare** in TopBar -> show `Baseline A (27/100)` vs. `Candidate B (100/100)`, `UNBLOCKED → 9.5m (11.1s)` egress improvement, and `9 Resolved` violations.
   - Click **Explain Deltas with AI** (`POST /api/ai/compare-explain`) for a live trade-study summary grounded strictly in those calculated deltas, and highlight `Download Judge Summary (PNG)` / `PDF`.
5. **Step 5 — Natural Language Generation & Full-Screen 3D Walk (`2:10–2:45`)**:
   - Return to Studio -> **Generate** tab: first try `"Design me a nice habitat"` to show it refuses to invent missing `crewSize`/`durationDays`/`gravity` requirements; then try `"Mars habitat for 6 astronauts, 180 days, 3 decks"` -> **Load into Studio** (`78/100`, `3` decks).
   - Toggle `Deck 1 / Deck 2 / Deck 3`, click **Expand 3D**, click **Walk A→B Path** through the open deck hatch, and switch lighting `Day / Sleep / Alert` + `0G Ref`.
