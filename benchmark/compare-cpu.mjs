import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const [binary, store, output] = process.argv.slice(2);
if (!binary || !store || !output) {
  throw new Error("Usage: node benchmark/compare-cpu.mjs <ollaya> <model-store> <new-output-dir>");
}
const runner = fileURLToPath(new URL("ollaya-cpu.mjs", import.meta.url));
const models = ["laya:multilingual", "decima:small", "decima:base", "decima:agent"];
const run = promisify(execFile);
await mkdir(output);
const hashes = new Map();

async function measure(model, split, mode) {
  const args = [runner, model, binary, store, split, mode];
  const { stdout } = await run(process.execPath, args);
  const report = JSON.parse(stdout);
  if (hashes.has(split) && hashes.get(split) !== report.corpus.sha256) {
    throw new Error(`Corpus changed during ${split} comparison`);
  }
  hashes.set(split, report.corpus.sha256);
  const file = `${model.replace(":", "-")}-${split}-${mode}.json`;
  await writeFile(join(output, file), stdout, { flag: "wx" });
  const { candidate, abstentions } = report.provider.metrics.all;
  const { warmP95Ms, sampledPeakRssKiB, requests } = report.experiment;
  const pct = value => value === null ? "—" : `${(value * 100).toFixed(1)}%`;
  console.log(`${split} · ${model} · ${mode} · F1 ${pct(candidate.f1)}`);
  return {
    model, mode, split, F1: candidate.f1, precision: pct(candidate.precision),
    recall: pct(candidate.recall), FP: candidate.fp, FN: candidate.fn, abstentions,
    requests, p95ms: Math.round(warmP95Ms), MiB: Math.round(sampledPeakRssKiB / 1024),
  };
}

// One daemon at a time. Freeze selection on dev; never select on eval.
const rows = [];
for (const model of models) rows.push(await measure(model, "dev", "direct"));
const winner = rows.reduce((best, row) => (row.F1 ?? -1) > (best.F1 ?? -1) ? row : best);
rows.push(await measure(winner.model, "dev", "hybrid"));
for (const model of models) rows.push(await measure(model, "eval", "direct"));
rows.push(await measure(winner.model, "eval", "hybrid"));
console.table(rows.map(row => ({ ...row, F1: row.F1?.toFixed(3) ?? "—" })));
