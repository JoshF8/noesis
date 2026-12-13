import { readFile } from "node:fs/promises";
import { byLanguage, loadCorpus } from "./system1.mjs";
import { classifyWindow } from "../dist/system1.js";
import { deferTentative } from "../dist/decima.js";

export function prioritize(prediction, scores) {
  if (prediction !== "tentative" || !scores) return prediction;
  return deferTentative(scores.probabilities) ? "abstain" : prediction;
}

const positive = kind => kind === "tentative" || kind === "explicit";

// Wilson 95%, one independent synthetic conversation per observation.
function interval(hits, n) {
  if (!n) return null;
  const z = 1.96;
  const center = hits + z ** 2 / 2;
  const margin = z * Math.sqrt(hits * (1 - hits / n) + z ** 2 / 4);
  return [center - margin, center + margin].map(x => x / (n + z ** 2));
}

function reliability(rows) {
  const scored = rows.filter(row => row.scores);
  if (!scored.length) return null;
  const bins = Array.from({ length: 5 }, () => ({ n: 0, sum: 0, hits: 0 }));
  let loss = 0;
  for (const { scores, expected } of scored) {
    const p = 1 - scores.probabilities.none;
    const y = Number(positive(expected));
    const bin = bins[Math.min(4, Math.floor(p * 5))];
    bin.n++;
    bin.sum += p;
    bin.hits += y;
    loss += (p - y) ** 2;
  }
  return {
    n: scored.length, brier: loss / scored.length,
    ece: bins.reduce((sum, bin) => sum + Math.abs(bin.sum - bin.hits), 0) / scored.length,
    bins: bins.map(({ n, sum, hits }) => n ? { n, mean: sum / n, observed: hits / n } : null),
  };
}

function metrics(rows, field) {
  const result = byLanguage(rows, field);
  for (const [language, summary] of Object.entries(result)) {
    const group = rows.filter(row => language === "all" || row.language === language);
    const critical = group.filter(row => row.critical);
    const missed = critical.filter(row => !positive(row[field])).map(row => row.id);
    const { tp, fn, fp } = summary.candidate;
    summary.recall95 = interval(tp, tp + fn);
    summary.precision95 = interval(tp, tp + fp);
    summary.critical = { n: critical.length, missed, recall95: interval(critical.length - missed.length, critical.length) };
    if (field === "prediction") summary.reliability = reliability(group);
  }
  return result;
}

export async function compare(report) {
  const { corpus, experiment, provider } = report;
  const { cases, sha256 } = await loadCorpus(corpus.split);
  const scores = new Map(experiment.scoresByWindow.map(row => [row.id, row]));
  if (sha256 !== corpus.sha256 || scores.size !== cases.length ||
      experiment.scoresByWindow.length !== cases.length ||
      experiment.format !== "choice" || !provider.name.startsWith("hybrid:decima:base@")) {
    throw new Error("Expected matching Decima Base hybrid choice report");
  }
  const rows = [];
  for (const { id, language, kind: expected, critical, messages } of cases) {
    const row = scores.get(id);
    const rule = await classifyWindow(messages);
    if (!row || (rule.reason === "unresolved" ? !row.scores || row.scores.choice !== row.prediction
      : row.scores !== null || row.prediction !== rule.kind)) throw new Error(`Invalid route: ${id}`);
    if (row.scores) {
      const p = row.scores.probabilities;
      const values = [p.none, p.tentative, p.explicit];
      if (!values.every(x => Number.isFinite(x) && x >= 0 && x <= 1) ||
          Math.abs(values.reduce((a, b) => a + b) - 1) > 0.001 ||
          p[row.prediction] !== Math.max(...values)) throw new Error(`Invalid probabilities: ${id}`);
    }
    rows.push({ ...row, language, expected, critical, calibrated: prioritize(row.prediction, row.scores) });
  }
  return {
    corpus, original: metrics(rows, "prediction"), calibrated: metrics(rows, "calibrated"),
    changed: rows.filter(row => row.prediction !== row.calibrated),
    missed: rows.filter(row => positive(row.expected) && !positive(row.calibrated)).map(row => row.id),
  };
}

if (import.meta.main) {
  const report = JSON.parse(await readFile(process.argv[2], "utf8"));
  console.log(JSON.stringify(await compare(report), null, 2));
}
