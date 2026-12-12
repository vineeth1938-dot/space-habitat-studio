# Contributing

Thank you for helping improve Space Habitat Studio. Start with the [user guide](docs/USER_GUIDE.md), [architecture](docs/ARCHITECTURE_AND_DEPLOYMENT.md) and [engineering references](docs/ENGINEERING_REFERENCES.md).

## Development setup

Use Node.js 24 LTS, npm and Python 3 (used by the converter unit test). Optional AI credentials and model weights are not required for ordinary checks.

```bash
npm ci
npm run dev
```

For the optional API, copy `.env.example` to a local `.env` and use `npm run dev:full`. Keep real credentials out of Git and browser-exposed variables.

## Make a focused change

1. Branch from the intended current base; do not rewrite published source or release history.
2. Keep application geometry consistent across 2D/3D rendering, containment, routing, optimization, serialization and backend validation.
3. Include units, assumptions and source context for changes to engineering/resource calculations. Distinguish study assumptions from independently verified physical requirements.
4. Add a regression test that checks observable behavior or independently calculated expected results.
5. Run `npm test`, `npm run typecheck` and `npm run build`. For UI changes, inspect the browser at desktop and narrow widths and include clean screenshots.
6. Describe what changed, why, how it was tested and any material limitations in the pull request.

Do not regenerate committed datasets, rerun paid evaluations, train models or replace recorded benchmark results as a routine maintenance step. If a research change requires those operations, agree the scope and cost with the owner first and keep its provenance explicit.

## Reports and proposals

Use [issue templates](https://github.com/vineeth1938-dot/space-habitat-studio/issues/new/choose) for reproducible bugs and feature proposals. For calculation issues, include the crew/duration/geometry/resource settings, expected result, source or arithmetic, and an exported minimal example with personal data removed.

Report credentials and security vulnerabilities privately through the [security process](SECURITY.md), not public issues.

## Publication and rights

Published stage branches represent controlled publication checkpoints; they do not redefine original development dates. No automated merge, force push, branch deletion or publication of private recovery/model artifacts is part of a contribution. Follow the owner's explicit release instructions.

A project-wide license has not yet been selected. Agree contribution and reuse terms with the owner before submitting material that requires a particular license. Do not include third-party content or model artifacts without compatible rights and attribution.
