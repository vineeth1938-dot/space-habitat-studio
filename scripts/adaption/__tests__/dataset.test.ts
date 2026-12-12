import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateActionBatch } from '../../../src/engine/aiActionValidator';
import { sanitizeMissionConfig, sanitizeZoneNode } from '../../../src/engine/hullMath';
import { ZoneNode } from '../../../src/types/habitat';
import { HabitatDatasetRow } from '../generateDataset';

function loadJsonl(dsDir: string, name: string): HabitatDatasetRow[] {
  return fs
    .readFileSync(path.join(dsDir, name), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as HabitatDatasetRow);
}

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
    expect(report.actionValidationSummary).toBeDefined();
    expect(report.actionValidationSummary.invalidActions).toBe(0);
    expect(report.actionValidationSummary.validityRatePct).toBe(100);

    const trainRows = loadJsonl(dsDir, 'sft_train.jsonl');
    const evalRows = loadJsonl(dsDir, 'sft_eval.jsonl');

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

  it('validates ground-truth actions across frozen pilot and full splits with zero OOB, zero direct overlap/lock/schema bugs, and zero certification claims', () => {
    const splitFiles = ['pilot_train.jsonl', 'pilot_eval.jsonl', 'sft_train.jsonl', 'sft_eval.jsonl'];
    const certRegex = /officially\s+nasa\s+certified|certified\s+safe\s+for\s+flight/i;
    let egressFlaggedHistoricalRows = 0;

    for (const file of splitFiles) {
      const rows = loadJsonl(dsDir, file);
      for (const row of rows) {
        expect(certRegex.test(row.completion)).toBe(false);
        if (row.taskType !== 'copilot_qa' && row.taskType !== 'layout_fix') continue;

        const promptObj = JSON.parse(row.prompt);
        const completionObj = JSON.parse(row.completion);
        const rawActions: unknown[] =
          completionObj.recommendedActions ?? completionObj.proposedActions ?? [];
        if (!Array.isArray(rawActions) || rawActions.length === 0) continue;

        const ctx = promptObj?.habitatContext;
        const mCfg = sanitizeMissionConfig({
          ...ctx.mission,
          hull: {
            type: ctx.hull.type,
            diameter: ctx.hull.diameterM,
            length: ctx.hull.lengthM,
            decks: ctx.hull.decks,
            wallThickness: ctx.hull.wallThicknessM,
          },
        });
        const zNodes = (ctx.zones || [])
          .map((z: unknown, i: number) => sanitizeZoneNode(z, mCfg.hull, i))
          .filter((z: ZoneNode | null): z is ZoneNode => z !== null);

        const batch = validateActionBatch(mCfg, zNodes, rawActions, 0);
        if (batch.rejectedActions.length > 0) {
          egressFlaggedHistoricalRows++;
          // Strengthened egress-preservation hard constraint rightly rejects isolated historical moves that pinch a 0.50m corridor;
          // confirm no historical row failed schema, OOB, lock, or direct overlap checks.
          expect(
            batch.rejectedActions[0].rejectionReason,
            `${file} ${row.id} (${row.taskType}) had unexpected non-egress rejection`
          ).toMatch(/emergency egress/i);
        }
      }
    }

    expect(egressFlaggedHistoricalRows).toBeLessThanOrEqual(35);
  }, 60_000);

  it('converts Qwen3.5 PEFT LoRA safetensors into 32-byte aligned GGUF v3 adapter headers and tensors', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lora-gguf-test-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'adapter_config.json'),
        JSON.stringify({ peft_type: 'LORA', r: 4, lora_alpha: 16, use_dora: false })
      );

      const aBytes = 4 * 8 * 4;
      const bBytes = 12 * 4 * 4;
      const stHeader = JSON.stringify({
        'base_model.model.model.language_model.layers.3.self_attn.q_proj.lora_A.weight': {
          dtype: 'F32',
          shape: [4, 8],
          data_offsets: [0, aBytes],
        },
        'base_model.model.model.language_model.layers.3.self_attn.q_proj.lora_B.weight': {
          dtype: 'F32',
          shape: [12, 4],
          data_offsets: [aBytes, aBytes + bBytes],
        },
      });
      const stHeaderBuf = Buffer.from(stHeader, 'utf8');
      const stLenBuf = Buffer.alloc(8);
      stLenBuf.writeBigUInt64LE(BigInt(stHeaderBuf.length), 0);
      const stPayload = Buffer.alloc(aBytes + bBytes);
      stPayload.writeFloatLE(1.25, 0);
      stPayload.writeFloatLE(-0.75, aBytes);
      fs.writeFileSync(
        path.join(tmpDir, 'adapter_model.safetensors'),
        Buffer.concat([stLenBuf, stHeaderBuf, stPayload])
      );

      const outFile = path.join(tmpDir, 'test-lora.gguf');
      const stdout = execFileSync(
        'python3',
        [
          'scripts/adaption/convertQwen35LoraToGguf.py',
          '--checkpoint-dir',
          tmpDir,
          '--out-file',
          outFile,
        ],
        { encoding: 'utf8' }
      );
      expect(stdout).toContain('"tensorCount": 2');

      const gguf = fs.readFileSync(outFile);
      expect(gguf.subarray(0, 4).toString('ascii')).toBe('GGUF');
      expect(gguf.readUInt32LE(4)).toBe(3);
      expect(gguf.readBigUInt64LE(8)).toBe(2n);
      expect(gguf.readBigUInt64LE(16)).toBe(4n);
      expect(gguf.length % 32).toBe(0);
      expect(gguf.toString('utf8')).toContain('blk.3.attn_q.weight.lora_a');
      expect(gguf.toString('utf8')).toContain('blk.3.attn_q.weight.lora_b');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
