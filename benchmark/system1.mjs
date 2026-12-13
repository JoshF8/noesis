import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod/v4";
import { digest, extractDecision } from "../dist/decisions.js";
import { classifyWindow, windowSchema } from "../dist/system1.js";
import { classifyWithLaya, layaModel } from "../dist/laya.js";

const splits = ["dev", "eval", "all", "legacy", "calibration", "final"];
const languages = ["es", "en", "mixed"];
const labels = ["none", "tentative", "explicit"];
const outcomes = [...labels, "abstain"];
const caseSchema = z.strictObject({
  id: z.string().regex(/^(es|en|mix)-(0[1-9]|[1-5]\d|60)$/u),
  language: z.enum(languages),
  domain: z.enum(["tech", "sales", "study", "personal"]).optional(),
  kind: z.enum(labels),
  messages: windowSchema,
});

export async function loadCorpus(split) {
  if (!splits.includes(split)) throw new Error(`Invalid split: ${split}`);
  const fresh = split === "calibration" || split === "final";
  const files = fresh ? [`system1-${split}.jsonl`] : ["system1-v1.jsonl"];
  if (!fresh && split !== "legacy") files.push(...languages.map(language => `system1-${language}.jsonl`));
  const schema = fresh ? caseSchema.extend({
    id: z.string().regex(/^[a-z]+-[a-z-]+$/u),
    critical: z.boolean(),
  }).refine(entry => entry.id.startsWith(`${entry.language}-`) &&
    (!entry.critical || entry.kind === "explicit")) : caseSchema;
  const sources = await Promise.all(files.map(file => readFile(new URL(file, import.meta.url), "utf8")));
  const source = sources.map(text => text.trimEnd()).join("\n");
  const ids = new Set();
  const windows = new Set();
  const cases = source.trimEnd().split(/\r?\n/u).map((line, index) => {
    try {
      const entry = schema.parse(JSON.parse(line));
      if (ids.has(entry.id)) throw new Error(`Duplicate ID: ${entry.id}`);
      ids.add(entry.id);
      const key = JSON.stringify(entry.messages);
      if (windows.has(key)) throw new Error(`Duplicate window: ${entry.id}`);
      windows.add(key);
      return entry;
    } catch (error) {
      throw new Error(`Invalid corpus line ${index + 1}: ${error.message}`, { cause: error });
    }
  });
  const selected = cases.filter(({ id }) => {
    const heldOut = Number(id.split("-")[1]) > 36;
    return split === "eval" ? heldOut : split !== "dev" || !heldOut;
  });
  return { cases: selected, sha256: digest(selected.map(entry => JSON.stringify(entry)).join("\n") + "\n") };
}

function baselinePrediction(messages) {
  const last = messages.at(-1);
  const candidate = last.role === "user" ? extractDecision(last.text) : undefined;
  if (!candidate) return "none";
  return candidate.tentative ? "tentative" : "explicit";
}

function ratio(numerator, denominator) {
  return denominator === 0 ? null : numerator / denominator;
}

function summarize(rows, field) {
  const confusion = Object.fromEntries(labels.map((label) => [
    label, Object.fromEntries(outcomes.map((outcome) => [outcome, 0])),
  ]));
  for (const row of rows) confusion[row.expected][row[field]]++;
  const { none, tentative, explicit } = confusion;
  const tp = tentative.tentative + tentative.explicit + explicit.tentative + explicit.explicit;
  const fp = none.tentative + none.explicit;
  const fn = tentative.none + tentative.abstain + explicit.none + explicit.abstain;
  return {
    windows: rows.length,
    exactAccuracy: ratio(none.none + tentative.tentative + explicit.explicit, rows.length),
    proposals: tp + fp,
    candidate: {
      tp, fp, fn,
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, tp + fn),
      f1: ratio(2 * tp, 2 * tp + fp + fn),
    },
    abstentions: none.abstain + tentative.abstain + explicit.abstain,
    confusion,
  };
}

export function byLanguage(rows, field) {
  return Object.fromEntries(["all", ...languages].map((language) => [
    language,
    summarize(language === "all" ? rows : rows.filter((row) => row.language === language), field),
  ]));
}

export async function runBenchmark(provider, { timing = false, split = "dev", onPrediction } = {}) {
  const { cases, sha256 } = await loadCorpus(split);
  if (provider && (typeof provider.name !== "string" || !provider.name.trim() ||
      typeof provider.classify !== "function")) {
    throw new Error("A benchmark provider must export a nonempty name and a classify function");
  }

  const rows = [];
  const durations = [];
  for (const { id, language, kind: expected, messages } of cases) {
    const row = { id, language, expected, baseline: baselinePrediction(messages) };
    row.isolated = (await classifyWindow(messages.slice(-1))).kind;
    row.contextual = (await classifyWindow(messages)).kind;
    if (provider) {
      // Pass only the source window, without IDs, languages or reference labels.
      const start = performance.now();
      row.provider = await provider.classify(structuredClone(messages));
      durations.push(performance.now() - start);
      if (!outcomes.includes(row.provider)) {
        throw new Error(`Invalid prediction from ${provider.name} for ${id}`);
      }
      onPrediction?.(id, row.provider);
    }
    rows.push({ ...row, messages });
  }
  durations.sort((a, b) => a - b);
  const percentile = p => durations[Math.ceil(durations.length * p) - 1];
  return {
    corpus: { split, sha256 },
    baseline: byLanguage(rows, "baseline"),
    isolated: byLanguage(rows, "isolated"),
    contextual: byLanguage(rows, "contextual"),
    contextChanges: rows.filter(row => row.isolated !== row.contextual).map(row => row.id),
    provider: provider ? {
      name: provider.name, metrics: byLanguage(rows, "provider"),
      ...(timing ? { latencyMs: { p50: percentile(0.5), p95: percentile(0.95) } } : {}),
    } : null,
    disagreements: rows.filter(row => row.expected !== row.baseline ||
      row.expected !== row.contextual || (provider && row.provider !== row.expected)),
  };
}

export function printSummary(report) {
  const percent = x => x === null ? "—" : (x * 100).toFixed(1) + "%";
  console.log(`System 1 · ${report.corpus.split} · ${report.baseline.all.windows} ventanas`);
  const rows = { Actual: report.baseline, Aislado: report.isolated, Contextual: report.contextual };
  if (report.provider) rows[report.provider.name.split("@")[0]] = report.provider.metrics;
  console.table(Object.fromEntries(Object.entries(rows).map(([name, { all }]) => [name, {
    Precisión: percent(all.candidate.precision), Recall: percent(all.candidate.recall),
    F1: percent(all.candidate.f1), Exactitud: percent(all.exactAccuracy),
    FP: all.candidate.fp, FN: all.candidate.fn, Abstenciones: all.abstentions,
  }])));
  if (report.provider?.latencyMs) console.log(`p95: ${report.provider.latencyMs.p95.toFixed(1)} ms`);
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    provider: { type: "string" }, split: { type: "string", default: "dev" }, json: { type: "boolean" },
  } });
  const provider = values.provider === "laya" ? {
    name: `system1+${layaModel}`,
    classify: async messages => (await classifyWindow(messages, classifyWithLaya)).kind,
  } : values.provider ? await import(pathToFileURL(resolve(values.provider))) : undefined;
  const report = await runBenchmark(provider, { timing: true, split: values.split });
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else printSummary(report);
}
