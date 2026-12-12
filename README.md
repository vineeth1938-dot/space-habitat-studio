# Space Habitat Studio

Design a space habitat in 2D and 3D, explore custom footprints, and check how layout choices affect modeled habitability and mission resources.

[**Open the live studio →**](https://vineeth1938-dot.github.io/space-habitat-studio/) · [User guide](docs/USER_GUIDE.md) · [Run locally](#run-locally) · [Report an issue](https://github.com/vineeth1938-dot/space-habitat-studio/issues/new/choose)

[![CI](https://github.com/vineeth1938-dot/space-habitat-studio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vineeth1938-dot/space-habitat-studio/actions/workflows/ci.yml)
[![Pages deployment](https://github.com/vineeth1938-dot/space-habitat-studio/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/vineeth1938-dot/space-habitat-studio/actions/workflows/deploy.yml)

![Space Habitat Studio showing a sample habitat, engineering warnings and the 3D corner view](docs/screenshots/studio-overview.png)

> An engineering design-exploration tool. Its scores and AI suggestions are model outputs, not NASA/ISRO certification, human-rating approval or flight-safety validation.

## What you can do

- **Synthesize by budget and materials (`Budget Build`):** generate a complete habitat (outer shape, decks, structural/interior/shielding materials, launch architecture, life-support reserves, optimized rooms and itemized parametric BOM) for a target USD budget, with honest infeasibility warnings when crew volume or life-support cannot fit.
- **Plan interiors:** place, resize and rotate functional zones; use grid snapping, locked modules and undo/redo.
- **Shape the habitat:** edit measurements, use footprint presets, or draw concave outlines with internal exclusions. Inspect the same layout in 2D and 3D across up to five decks.
- **Inspect design trade-offs:** examine modeled volume, acoustics, separation, illumination, ventilation, shielding and A* emergency routes.
- **Assess mission resources:** configure crew demand, oxygen/water/food inventories, equipment capacity, power, reserves, outages and resupply.
- **Compare alternatives:** review layout changes, run deterministic optimization, explore failure drills, and export reports and snapshots.
- **Use AI assistance:** ask the Adaption-backed Copilot for suggestions, audits, optimization proposals and mission interpretation; review deterministic validation and proposed changes before accepting them.

## Try it in three minutes

1. [Open the studio](https://vineeth1938-dot.github.io/space-habitat-studio/) and inspect the **Cramped Faulty Baseline**. Its warnings are intentional demonstration data.
2. Open **Budget Build** to synthesize a full habitat and material stack for your target USD budget, crew size, mission duration and destination gravity (`0g`, `1/6g` Lunar or `3/8g` Mars), inspect its itemized parametric BOM, and apply it with full Undo and Compare support.
3. Open **Mission** to tune crew size and duration, use **Geom** for measurements, materials and footprint editing, and open **Res** (e.g. **Load NTRS Table 1 Open-Loop Baseline**) to inspect life-support endurance and reserves.
4. Run **Auto-Optimize**, compare before-and-after deltas and use **3D Walk** to inspect the layout. Review remaining warnings before exporting JSON/HTML reports or snapshots.

### What does “Resource Adequacy” mean?

It asks whether the **configured supplies and equipment** can meet modeled crew demand for the selected mission duration.

- **Not Assessed:** no explicit resource configuration has been loaded. This is not a pass or a failure.
- **Incomplete:** required resource inputs are missing or invalid.
- **Adequate (Modeled):** the configured study meets its modeled demand and reserve criteria.
- **Deficit / Critical Shortfall:** the study has reserve, power, capacity or supply shortfalls; inspect the limiting subsystem.

Loading a preset supplies **example planning assumptions and inventories**. It does not prove that real equipment, storage or power is installed. The geometric design score and resource assessment are separate. See the [resource walkthrough](docs/USER_GUIDE.md#resources-and-endurance).

## Browser demo and full-stack app

| Capability | GitHub Pages demo | Local / separately hosted backend |
| --- | --- | --- |
| CAD, custom geometry, budget & materials synthesis, deterministic checks, resources and comparisons | Available in the browser | Available |
| Adaption Copilot and cloud AI workflows | Require an explicitly configured external API backend | Require Express and a valid server-side Adaption key |
| Optional fine-tuned local model | Requires a reachable configured model backend | Requires separately preserved model artifacts and runtime |

GitHub Pages hosts the frontend; it cannot run the Express server. An unavailable AI backend does not disable the offline editor. The repository does not provide public access to a private Adaption account, retrieval index or model checkpoint.

## Run locally

Use **Node.js 24 LTS** and npm. CI uses Node 24. Python 3 is needed by the model-converter unit test and optional conversion tooling; normal CAD usage does not need CUDA or model weights.

```bash
git clone https://github.com/vineeth1938-dot/space-habitat-studio.git
cd space-habitat-studio
npm ci
npm run dev
```

Open `http://localhost:5173`. For the frontend and API together:

```bash
cp .env.example .env
# Set ADAPTION_API_KEY in this local server-only file if using cloud AI.
npm run dev:full
```

The API listens on `http://127.0.0.1:8787`; Vite proxies `/api` there. Without a configured key, the API reports its unconfigured state and deterministic/offline functions remain available. Set a stack slug or retrieval IDs only for resources your account can access.

**Never place API keys in `VITE_*` variables or commit `.env`.** For a separately hosted API and Pages configuration, see [Deployment](docs/DEPLOYMENT.md).

## Validate a change

```bash
npm test
npm run typecheck
npm run build
```

These checks do not require a paid inference call, model training, dataset regeneration or downloaded weights. The separate [CI workflow](https://github.com/vineeth1938-dot/space-habitat-studio/actions/workflows/ci.yml) runs tests, TypeScript checks and the build. The existing Pages workflow builds and deploys `main`.

Historical AI benchmark records are in `datasets/eval_results.json`; their task mix, model, sample counts and timestamps matter. Validator approval rates describe those recorded proposals, not overall mission-safety accuracy. Do not regenerate datasets or rerun paid benchmarks merely to run the application.

## Project layout

```text
src/components/       Editor, geometry, budget builder, resource and AI interfaces
src/engine/           Geometry, routing, habitability, resources, budget synthesizer and validation
src/data/             Zone catalog, material catalog, presets and engineering references
src/store/            Workspace state, history and persistence
server/               Express API, provider integration and security controls
scripts/adaption/     Dataset, evaluation and optional model tooling
datasets/             Synthetic splits and recorded evaluation evidence
docs/                 Guides, references and project documentation
```

## Documentation

- [User guide and resource assessment](docs/USER_GUIDE.md)
- [Deployment and backend configuration](docs/DEPLOYMENT.md)
- [Architecture](docs/ARCHITECTURE_AND_DEPLOYMENT.md)
- [Engineering references and limitations](docs/ENGINEERING_REFERENCES.md)
- [Adaption integration and recorded evaluations](docs/ADAPTION_INTEGRATION_AND_CREDITS.md)
- [Development/publication provenance](PUBLICATION_PROVENANCE.md)
- [Contributing](CONTRIBUTING.md) · [Security reporting](SECURITY.md)

## Engineering scope and provenance

Resource baselines cite [NASA NTRS 20160005782, Table 1](https://ntrs.nasa.gov/citations/20160005782). Related references include [ISS ECLSS](https://www.nasa.gov/reference/environmental-control-and-life-support-systems-eclss/), [CHAPEA](https://www.nasa.gov/humans-in-space/chapea/about-chapea/), [ISRO Gaganyaan](https://www.isro.gov.in/Gaganyaan.html) and [Bharatiya Antariksh Station](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2291822&lang=1&reg=48). Referencing these programs does not imply agency endorsement.

Custom footprints are conceptual planar geometries with corresponding 3D representations, not a general pressure-vessel or structural-certification solver. Budget Builder and BOM USD figures are parametric conceptual planning estimates, not procurement quotes or launch manifest bids. Reference values, geometry/routing approximations and user-entered equipment assumptions define what the model can assess. Verify the actual requirement revision and external engineering evidence before using a result for a real mission.

The November foundation, later AI integration and subsequent mentor-driven upgrades have different development dates. [Publication provenance](PUBLICATION_PROVENANCE.md) records the source-to-publication mapping; publication checkpoints do not create a new development timeline.

## Licensing

A project-wide license has not yet been declared. No additional license grant is implied by this README. Dependencies, reference materials and optional model artifacts have their own terms; model weights and private recovery artifacts are not included in the repository.
