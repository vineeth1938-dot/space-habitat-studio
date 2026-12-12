# Engineering References & Validation Methodology

> **Important Non-Certification Notice**: Space Habitat Studio and its Adaption AI Copilot provide early-stage architectural trade-study heuristics. Readiness scores (`0–100`) and AI suggestions do **not** constitute formal NASA human-rating certification, safety approval, or flight qualification.

## Verified Authoritative Sources

1. **NASA-STD-3001, Volume 2 (Revisions C & D): NASA Space Flight Human-System Standard — Human Factors, Habitability, and Environmental Health**
   - **`[V2 6078] / [V2 6079]` Continuous Acoustics (§6.6)**: Limits continuous noise in habitable work areas to `NC-50` and Crew Quarters / sleep zones to quieter curves (`NC-40` in standard / modeled cleanly in studio via `<= 50 dBA` combined received level heuristic in `ruleEngine.ts`). `[V2 6115]` covers 24h cumulative noise exposure dose.
   - **`[V2 6.2]` Atmosphere & Inter-Module Ventilation (CO₂ / IMV)**: Models IMV duct distance (`<= 8.0m`) and unobstructed doorway frontage from `ECLSS` bays to occupied `Crew Quarters` to flag dead-end stagnant CO₂ pockets.
   - **`[V2 7.4]` Bio-Isolation & Cross-Contamination**: Enforces `>= 3.0m` separation between waste/hygiene (`UWMS`) bays and food-prep (`Galley`) or clinical (`Medical`) zones.
   - **`[V2 8.2]` Net Habitable Volume (NHV)**: Scales required NHV per crewmember from `15.0 m³/crew` (<=30d) linearly up to `25.0 m³/crew` (>=180d) after deducting hull wall thickness, structural decks, dead volume, and equipment rack displacement (`hullMath.ts`, `ruleEngine.ts`).
   - **Table `8.7-1` Illuminance**: Enforces `>= 108 lux` general translation/stowage lighting plus `>= 1.25m` circadian buffer between bright task bays (`Galley` 350 lx / `Medical` 500 lx) and `Crew Quarters`.
   - **`[V2 8011]` Microgravity Local-Vertical Alignment**: Flags `>= 45 deg` orientation mismatches between adjacent workstations in `0g` (Skylab / ISS heritage).
   - **`[V2 6095]` Radiation Protection & SPE Refuge**: Evaluates Solar Particle Event storm shelter capacity (`>= 1.5 m³/crew`), worst-case A* transit time, and parasitic TransHab hydrogen-rich (`H2O` Stowage / ECLSS) areal shielding bonus (`+g/cm²`).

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
