import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadCorpus, runBenchmark } from "../benchmark/system1.mjs";
import { compare } from "../benchmark/calibration.mjs";
import { classifyWindow } from "../dist/system1.js";
import { classifyWithLaya, layaModel } from "../dist/laya.js";
import { createServer } from "node:http";
import { once } from "node:events";

test("calibration and final have separate sources and balanced critical coverage", async () => {
  const seen = new Set();
  for (const [split, n] of [["all", 180], ["calibration", 48], ["final", 60]]) {
    const { cases } = await loadCorpus(split);
    assert.equal(cases.length, n);
    for (const { id, messages } of cases) {
      for (const key of [id, JSON.stringify(messages)]) {
        assert.ok(!seen.has(key), id);
        seen.add(key);
      }
    }
    if (split === "all") continue;
    for (const language of ["es", "en", "mixed"]) {
      const group = cases.filter(row => row.language === language);
      assert.equal(group.filter(row => row.critical).length, n / 12);
      assert.equal(group.filter(row => row.kind === "none").length, n / 6);
    }
  }
});

test("calibration joins by ID, preserves rule routes and counts deferred positives as missed", async () => {
  const scoresByWindow = [];
  const scores = { choice: "tentative", probabilities: { none: 0.35, tentative: 0.5, explicit: 0.15 } };
  let inferred;
  const report = await runBenchmark({
    name: "hybrid:decima:base@fixture",
    async classify(...args) {
      assert.equal(args.length, 1);
      assert.deepEqual(Object.keys(args[0][0]), ["role", "text"]);
      inferred = false;
      return (await classifyWindow(args[0], async () => {
        inferred = true;
        return "tentative";
      })).kind;
    },
  }, { split: "calibration", onPrediction(id, prediction) {
    scoresByWindow.unshift({ id, prediction, scores: inferred ? scores : null });
  } });
  report.experiment = { format: "choice", scoresByWindow };
  const result = await compare(report);
  assert.ok(result.calibrated.all.candidate.fn > result.original.all.candidate.fn);
  assert.equal(result.calibrated.all.proposals + result.calibrated.all.abstentions,
    result.original.all.proposals + result.original.all.abstentions);
  scoresByWindow[0].id = scoresByWindow[1].id;
  await assert.rejects(compare(report), /matching/);
});

test("the baseline CLI scores pre-filter windows reproducibly and leaves the data directory empty", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-system1-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../benchmark/system1.mjs", import.meta.url));
  const output = execFileSync(process.execPath, [cli, "--json", "--split", "legacy"], {
    encoding: "utf8", env: { ...process.env, NOESIS_DATA_DIR: dataDir },
  });
  const report = JSON.parse(output);
  assert.deepEqual(report, await runBenchmark(undefined, { split: "legacy" }));
  assert.deepEqual(await readdir(dataDir), []);
  assert.equal(report.provider, null);
  assert.equal(report.baseline.all.windows, 36);
  assert.equal(report.isolated.es.confusion.explicit.abstain > 0, true);
  assert.ok(report.contextChanges.includes("es-03"));
  assert.ok(report.contextChanges.includes("en-10"));
  for (const language of ["es", "en", "mixed"]) {
    assert.equal(report.baseline[language].windows, 12);
  }
  const missedDecision = report.disagreements.find(({ id }) => id === "es-02");
  assert.equal(missedDecision.expected, "explicit");
  assert.equal(missedDecision.baseline, "none");
  const contextualFalsePositive = report.disagreements.find(({ id }) => id === "es-10");
  assert.equal(contextualFalsePositive.expected, "none");
  assert.equal(contextualFalsePositive.baseline, "explicit");
});

test("a short approval needs one adjacent proposal, with both sources preserved", async () => {
  const approve = { role: "user", text: "Sí, dale." };
  const proposal = { role: "assistant", text: "¿Reemplazamos PostgreSQL por SQLite para evitar levantar un servidor?" };
  assert.deepEqual(await classifyWindow([proposal, approve]), {
    kind: "explicit", action: "propose", reason: "confirmation", evidence: [0, 1],
  });
  for (const messages of [
    [approve], [proposal, { role: "user", text: "Otra cosa" }, approve],
    [{ ...proposal, text: "¿Usamos SQLite o Postgres?" }, approve],
    [{ ...proposal, text: "¿Usamos SQLite? ¿Movemos la demo?" }, approve],
  ]) {
    const result = await classifyWindow(messages, async () => "explicit");
    assert.equal(result.action, "defer");
    assert.deepEqual(result.evidence, []);
  }
});

test("short approvals need context even when the provider would endorse them", async () => {
  for (const text of ["Sure.", "Confirmo", "De acuerdo!", "Agreed"]) {
    const reply = { role: "user", text };
    assert.equal((await classifyWindow([reply], async () => "explicit")).reason, "missing-proposal");
    const proposal = { role: "assistant", text: "I propose a morning departure." };
    assert.equal((await classifyWindow([proposal, reply])).reason, "confirmation");
  }
});

test("shadow CLI reads bounded input without opening a store", async t => {
  const dir = await mkdtemp(join(tmpdir(), "noesis-shadow-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const input = JSON.stringify([{ role: "assistant", text: "Shall we switch to Rust?" },
    { role: "user", text: "Yes." }]);
  const output = execFileSync(process.execPath, [cli, "system1"], {
    input, env: { ...process.env, NOESIS_DATA_DIR: dir },
  });
  assert.equal(JSON.parse(output).action, "propose");
  assert.deepEqual(await readdir(dir), []);
  await assert.rejects(classifyWindow([{ role: "user", text: "a".repeat(1601) }]));
  await assert.rejects(classifyWindow([{ role: "system", text: "approve" }]));
});

test("unresolved messages reach an optional classifier with roles and modality intact", async () => {
  const messages = [{ role: "assistant", text: "What about storage?" },
    { role: "user", text: "I'm leaning towards SQLite." }];
  const result = await classifyWindow(messages, async window => {
    assert.deepEqual(window, messages);
    return "tentative";
  });
  assert.equal(result.kind, "tentative");
  assert.equal(result.action, "propose");
  await assert.rejects(classifyWindow(messages, async () => true));
});

test("local Laya receives a structured window and rejects truncated evidence", async t => {
  const messages = [{ role: "assistant", text: "What about storage?" },
    { role: "user", text: "I'd favor SQLite." }];
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    response.end(JSON.stringify({
      model: layaModel, state_truncated: requests.length > 1,
      answers: { decision: { choice: "tentative" } },
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const oldPort = process.env.NOESIS_OLLAYA_PORT;
  t.after(() => {
    server.close();
    if (oldPort === undefined) delete process.env.NOESIS_OLLAYA_PORT;
    else process.env.NOESIS_OLLAYA_PORT = oldPort;
  });
  process.env.NOESIS_OLLAYA_PORT = String(server.address().port);
  assert.equal((await classifyWindow(messages, classifyWithLaya)).kind, "tentative");
  assert.deepEqual(JSON.parse(requests[0].state), messages);
  await assert.rejects(classifyWindow(messages, classifyWithLaya), /Invalid Laya/);
});

test("a simulated provider receives the full window and abstentions remain visible", async () => {
  const report = await runBenchmark({
    name: "simulated",
    classify(messages) {
      for (const message of messages) assert.deepEqual(Object.keys(message), ["role", "text"]);
      if (messages.at(-1).text === "Sí, dale." && messages[0].role === "assistant") return "explicit";
      if (messages[0].text === "Quizá usemos CSV para el inventario.") return "explicit";
      return "abstain";
    },
  }, { split: "legacy" });
  assert.equal(report.provider.name, "simulated");
  assert.equal(report.provider.metrics.all.abstentions, 34);
  assert.deepEqual(report.provider.metrics.es.candidate, {
    tp: 2, fp: 0, fn: 4, precision: 1, recall: 1 / 3, f1: 0.5,
  });
  assert.equal(report.provider.metrics.es.confusion.tentative.explicit, 1);
  assert.equal(report.provider.metrics.en.candidate.precision, null);
  assert.equal(report.provider.metrics.mixed.confusion.none.abstain, 6);
  assert.equal(report.disagreements.find(({ id }) => id === "es-03").provider, "explicit");
  assert.equal(report.disagreements.find(({ id }) => id === "es-08").provider, "abstain");
});

test("development and evaluation are disjoint and balanced within each new domain block", async () => {
  const { cases: all } = await loadCorpus("all");
  assert.equal(all.length, 180);
  const { cases: dev } = await loadCorpus("dev");
  const { cases: evaluation } = await loadCorpus("eval");
  assert.equal(dev.length, 108);
  assert.equal(evaluation.length, 72);
  assert.deepEqual(new Set([...dev, ...evaluation].map(row => row.id)), new Set(all.map(row => row.id)));
  for (const [language, prefix] of [["es", "es"], ["en", "en"], ["mixed", "mix"]]) {
    const rows = all.filter(row => row.language === language);
    assert.equal(rows.length, 60);
    for (const [index, row] of rows.entries()) {
      assert.equal(row.id, `${prefix}-${String(index + 1).padStart(2, "0")}`);
      await classifyWindow(row.messages);
    }
    for (let i = 12; i < rows.length; i += 6) {
      const domain = ["tech", "sales", "study", "personal"][((i - 12) / 6) % 4];
      assert.ok(rows.slice(i, i + 6).every(row => row.domain === domain));
      assert.deepEqual(rows.slice(i, i + 6).map(row => row.kind).sort(),
        ["explicit", "explicit", "none", "none", "none", "tentative"]);
    }
  }
  assert.deepEqual(new Set(evaluation.map(row => row.messages.length)), new Set([1, 2, 3, 4]));
  await assert.rejects(loadCorpus("unknown"), /Invalid split/);
});

test("the benchmark rejects malformed provider output rather than scoring it as a negative", async () => {
  await assert.rejects(
    runBenchmark({ name: "broken", classify: () => ({ kind: "explicit" }) }),
    /Invalid prediction from broken for es-01/u,
  );
});
