# Engineering References & Validation Methodology

> **Important Non-Certification Notice**: Space Habitat Studio and its Adaption AI Copilot provide early-stage architectural trade-study heuristics. Readiness scores (`0–100`) and AI suggestions do **not** constitute formal NASA human-rating certification, safety approval, or flight qualification.

## Verified Authoritative Sources

1. **NASA-STD-3001, Volume 2 (Revisions C & D): NASA Space Flight Human-System Standard — Human Factors, Habitability, and Environmental Health**
   - **`[V2 6078] / [V2 6079]` Continuous Acoustics (§6.6)**: Limits continuous noise in habitable work areas to `NC-50` and Crew Quarters / sleep zones to quieter curves (`NC-40` in standard / modeled cleanly in studio via `<= 50 dBA` combined received level heuristic in `ruleEngine.ts`). `[V2 6115]` covers 24h cumulative noise exposure dose.
   - **`[V2 6.2]` Atmosphere & Inter-Module Ventilation (CO₂ / IMV)**: Models IMV duct distance (`<= 8.0m`) and unobstructed doorway frontage from `ECLSS` bays to occupied `Crew Quarters` to flag dead-end stagnant CO₂ pockets.
   - **`[V2 7.4]` Bio-Isolation & Cross-Contamination**: Enforces `>= 3.0m` separation between waste/hygiene (`UWMS`) bays and food-prep (`Galley`) or clinical (`Medical`) zones.
   - **`[V2 8.2]` Net Habitable Volume (NHV)**: Scales required NHV per crewmember from `15.0 m³/crew` (<=30d) linearly up to `25.0 m³/crew` (>=180d) after deducting hull wall thickness, structural decks, dead volume, and equipment rack displacement (`hullMath.ts`, `ruleEngine.ts`).
   - **Table `8.7-1` Illuminance**: Enforces `>= 108 lux` general translation/storage lighting plus `>= 1.25m` circadian buffer between bright task bays (`Galley` 350 lx / `Medical` 500 lx) and `Crew Quarters`.
   - **`[V2 8011]` Microgravity Local-Vertical Alignment**: Flags `>= 45 deg` orientation mismatches between adjacent workstations in `0g` (Skylab / ISS heritage).
   - **`[V2 6095]` Radiation Protection & SPE Refuge**: Evaluates Solar Particle Event storm shelter capacity (`>= 1.5 m³/crew`), worst-case A* transit time, and parasitic TransHab hydrogen-rich (`H2O` Storage / ECLSS) areal shielding bonus (`+g/cm²`).

2. **NASA Human Integration Design Handbook (HIDH, NASA/SP-2010-3407)**
   - Acoustic Noise Control Plans, compartment zoning separation, privacy considerations for long-duration missions (`>= 180d`), and multi-level translation corridors.

3. **NASA/TM-2015-218564 — Minimum Acceptable Net Habitable Volume for Long-Duration Exploration Missions** *(Whitmire, Leveton, et al., April 2015)*
   - Basis for asymptotic NHV scaling at 180+ days and Stromgren volumetric allocation modeling.

4. **ESA Columbus / ISS Heritage & NOAA SWPC Live Telemetry**
   - ISS Destiny/Node & ESA Columbus continuous acoustic isolation benchmarks.
   - Live GOES Primary X-Ray Flux (`>=0.1-0.8nm`) and Integral Proton Flux (`>=10 MeV`) JSON telemetry via NOAA SWPC (`src/services/noaaSpaceWeather.ts`).

## Provenance Classification in UI & Datasets
- **`Verified Rule` (`verified_rule`)**: Directly computed by deterministic mathematical checks in `src/engine/ruleEngine.ts` and `src/engine/egressAStar.ts`.
- **`Engineering Assumption` (`engineering_assumption`)**: Heuristic design checks grounded in NASA HIDH (e.g., sleep-to-common bay privacy buffer, empty-deck distribution).
- **`AI Recommendation` (`ai_recommendation`)**: Adaption AI synthesis output. All coordinate/action suggestions pass `validateAndSimulateAiAction()` before preview or application.
- **Training Dataset (`deterministic_engine_synthetic`)**: Programmatically labeled by the deterministic engines for reproducible SFT; explicitly distinguished from flight empirical data.

## Audited Score Delta Verification (27 → 100 Baseline Case)
- **Case**: Applying `apply_rule_fix` for `acoustic-ex-1-cq-1` on `Cramped Faulty Baseline (Demo)` advances the readiness score from `27/100` (`5` critical, `4` warning across `10` modules) to `100/100` (`0` critical, `0` warning).
- **Verified Root Cause**: Because the 1-deck baseline is tightly packed, moving `Exercise & ARED` alone cannot satisfy `≥ 5.5m` / `≤ 50 dBA` acoustic isolation without colliding with adjacent modules. `applyTargetedRuleFix()` (`src/engine/targetedFix.ts`) therefore invokes its deck-scoped fallback `optimizeTargetDecksOnly(mission, zones, Set([0]))`, transparently reporting `"Repacked Deck 1 modules to resolve NASA-STD-3001-V2-6.6 (27 → 100)."`
- **No Loopholes Verified**: All `10` original functional zones remain present inside pressure-hull boundaries (`isRectInsideHull === true`) with `0` module overlaps (`<= 0.02 m²`) and unobstructed A* airlock/storm-shelter egress. Conversely, targeted single-zone fixes on non-overlapping constraints (e.g., `contam-hyg-1-galley-1`: `27 → 37`, `egress-airlock-blocked`: `27 → 38`, `orient-0g-mismatch`: `27 → 29`, `airflow-co2-pocket`: `27 → 30`) relocate only the offending zone(s).
