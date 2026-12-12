import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();

function parseTgzCheckpoint(tgzArg) {
  const tgzPath = path.resolve(ROOT_DIR, tgzArg);
  if (!fs.existsSync(tgzPath)) {
    throw new Error(`Checkpoint archive not found: ${tgzPath}`);
  }

  const baseName = path.basename(tgzPath).replace(/\.(tar\.gz|tgz)$/i, '');
  const extractDir = path.join(path.dirname(tgzPath), baseName);
  fs.mkdirSync(extractDir, { recursive: true });

  execFileSync('tar', ['-xf', tgzPath, '-C', extractDir], { stdio: 'inherit' });

  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        files.push(full);
      }
    }
  };
  walk(extractDir);

  const adapterConfigFile = files.find((f) => path.basename(f) === 'adapter_config.json');
  const trainerStateFile = files.find((f) => path.basename(f) === 'trainer_state.json');
  const adapterDir = adapterConfigFile ? path.dirname(adapterConfigFile) : extractDir;

  const adapterConfig = adapterConfigFile
    ? JSON.parse(fs.readFileSync(adapterConfigFile, 'utf8'))
    : null;

  let trainerSummary = null;
  if (trainerStateFile) {
    const state = JSON.parse(fs.readFileSync(trainerStateFile, 'utf8'));
    const logHistory = Array.isArray(state?.log_history) ? state.log_history : [];
    const losses = logHistory
      .filter((x) => typeof x.loss === 'number')
      .map((x) => Number(x.loss));
    const evalLosses = logHistory
      .filter((x) => typeof x.eval_loss === 'number')
      .map((x) => Number(x.eval_loss));
    trainerSummary = {
      globalStep: state?.global_step ?? null,
      epoch: state?.epoch ?? null,
      bestMetric: state?.best_metric ?? null,
      initialTrainLoss: losses.length > 0 ? losses[0] : null,
      finalTrainLoss: losses.length > 0 ? losses[losses.length - 1] : null,
      minEvalLoss: evalLosses.length > 0 ? Math.min(...evalLosses) : null,
      logEntriesCount: logHistory.length,
    };
  }

  const modelfilePath = path.join(extractDir, 'Modelfile.qwen35-4b-ft');
  const modelfileContent = [
    'FROM qwen3.5:4b',
    `ADAPTER ${adapterDir}`,
    'PARAMETER num_ctx 8192',
    'PARAMETER temperature 0.1',
    '',
  ].join('\n');
  fs.writeFileSync(modelfilePath, modelfileContent);

  const summary = {
    generatedAtUtc: new Date().toISOString(),
    tgzPath,
    extractDir,
    adapterDir,
    modelfilePath,
    extractedFilesCount: files.length,
    hasAdapterSafetensors: files.some((f) => f.endsWith('adapter_model.safetensors')),
    adapterConfig,
    trainerSummary,
    nextCommands: {
      createOllamaModel: `ollama create space-habitat-qwen35-4b-ft -f "${modelfilePath}"`,
      evalPilot20:
        'npm run adaption:eval -- datasets/pilot_eval.jsonl space-habitat-qwen35-4b-ft --base-url http://127.0.0.1:11434',
      evalSft40:
        'npm run adaption:eval -- datasets/sft_eval.jsonl space-habitat-qwen35-4b-ft --limit 40 --base-url http://127.0.0.1:11434',
      startBackendWithFinetuned:
        'ADAPTION_FINETUNED_BASE_URL=http://127.0.0.1:11434 ADAPTION_FINETUNED_MODEL=space-habitat-qwen35-4b-ft npm run server:dev',
    },
  };

  const outPath = path.resolve(ROOT_DIR, 'datasets/finetuned_training_summary.json');
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

const arg = process.argv[2];
if (!arg) {
  console.error('Usage: node scripts/adaption/prepareLocalFinetuned.mjs datasets/checkpoints/<expId>.tgz');
  process.exit(1);
}
parseTgzCheckpoint(arg);
