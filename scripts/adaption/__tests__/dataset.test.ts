import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { HabitatDatasetRow } from '../generateDataset';

describe('Adaption Training & Evaluation Datasets Integrity', () => {
  const dsDir = path.resolve(process.cwd(), 'datasets');

  it('produces deduplicated, zero-leakage pilot & full SFT datasets meeting AutoScientist ≥1,000 row minimum', () => {
    const reportPath = path.join(dsDir, 'dataset_report.json');
    expect(fs.existsSync(reportPath), 'Run npm run adaption:generate-dataset before testing').toBe(
      true
    );

    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    expect(report.trainEvalScenarioOverlapCount).toBe(0);
    expect(report.counts.pilotTrain).toBe(100);
    expect(report.counts.pilotEval).toBe(20);
    expect(report.counts.sftTrain).toBeGreaterThanOrEqual(1000);
    expect(report.counts.sftEval).toBeGreaterThanOrEqual(100);

    const loadJsonl = (name: string): HabitatDatasetRow[] =>
      fs
        .readFileSync(path.join(dsDir, name), 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l));

    const trainRows = loadJsonl('sft_train.jsonl');
    const evalRows = loadJsonl('sft_eval.jsonl');

    const trainHashes = new Set(trainRows.map((r) => r.scenarioHash));
    const evalHashes = new Set(evalRows.map((r) => r.scenarioHash));
    for (const eh of evalHashes) {
      expect(trainHashes.has(eh)).toBe(false);
    }

    // Spot check schema & prompt/completion parseability
    for (const r of [...trainRows.slice(0, 15), ...evalRows.slice(0, 10)]) {
      expect(typeof r.prompt).toBe('string');
      expect(typeof r.completion).toBe('string');
      expect(r.provenance).toBe('deterministic_engine_synthetic');
      expect(() => JSON.parse(r.prompt)).not.toThrow();
      expect(() => JSON.parse(r.completion)).not.toThrow();
    }
  });
});
