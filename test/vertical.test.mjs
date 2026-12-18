import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { previousAssistant } from "../integrations/opencode/context.mjs";
import { decimaModel } from "../dist/decima.js";
import { captureMetrics, enqueuePrompt, openStore, processTurns, releaseTurns } from "../dist/storage.js";

const cli = resolve("dist/cli.js");

async function run(args, dataDir, input, environment) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      env: { ...process.env, ...environment, NOESIS_DATA_DIR: dataDir },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) reject(new Error(`noesis ${args.join(" ")} exited ${code}: ${stderr}\n${stdout}`));
      else resolvePromise(stdout.trim());
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function jsonCommand(args, dataDir, input) {
  const output = await run(args, dataDir, input);
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`Expected JSON from noesis ${args.join(" ")}; received: ${output}`);
  }
}

async function hook(dataDir, harness, event) {
  assert.equal(await run(["hook", harness], dataDir, JSON.stringify(event)), "");
}

function turn(event, session, id, prompt) {
  return {
    hook_event_name: event,
    session_id: session,
    turn_id: id,
    message_id: id,
    ...(prompt === undefined ? {} : { prompt }),
  };
}

test("OpenCode uses only adjacent completed assistant text, with attribution and no isolated assent", async t => {
  const dir = await mkdtemp(join(tmpdir(), "noesis-context-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const text = "¿Usamos SQLite para el catálogo?";
  const event = { sessionID: "a", messageID: "m", prompt: { text: "Sí, dale." } };
  const history = [{ type: "assistant", time: { completed: 123 }, content: [
    { type: "reasoning", text: "private" }, { type: "text", text },
  ] }];
  const session = { async context(input) {
    assert.equal(input.sessionID, "a");
    return history;
  } };
  const previous = await previousAssistant(session, event);
  assert.equal(previous, text);
  history.push({ type: "user", id: "intervening" });
  assert.equal(await previousAssistant(session, event), undefined);
  for (const id of ["a", "b"]) {
    await hook(dir, "opencode", { ...turn("UserPromptSubmit", id, "m", event.prompt.text),
      previous_assistant: id === "a" ? previous : undefined });
    await hook(dir, "opencode", turn("Stop", id, "m"));
  }
  await run(["process"], dir);
  const db = new DatabaseSync(join(dir, "context.sqlite"));
  try {
    const rows = db.prepare("SELECT value,state,quote FROM decision JOIN evidence USING(version)").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].value, `Asistente: ${text}\nUsuario: Sí, dale.`);
    assert.equal(rows[0].state, "pending");
    assert.equal(rows[0].quote, event.prompt.text);
    assert.equal(db.prepare("SELECT count(*) n FROM turn WHERE previous_assistant IS NOT NULL").get().n, 0);
  } finally {
    db.close();
  }
});

test("capture defers attributed positives, denials and missed corrections without promoting negatives", async t => {
  const dir = await mkdtemp(join(tmpdir(), "noesis-policy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const old = process.env.NOESIS_DATA_DIR;
  process.env.NOESIS_DATA_DIR = dir;
  const db = openStore();
  if (old === undefined) delete process.env.NOESIS_DATA_DIR;
  else process.env.NOESIS_DATA_DIR = old;
  t.after(() => db.close());
  const prompts = ["Eva dijo «compramos el azul»", "We haven't settled on a date.",
    "Change of plans: vamos en tren.", "Leo said: “We picked green.”"];
  for (const [i, prompt] of prompts.entries()) {
    enqueuePrompt(db, "opencode", turn("UserPromptSubmit", "s", String(i), prompt));
  }
  releaseTurns(db, "opencode", turn("Stop", "s", "end"));
  await processTurns(db, async ([message]) => prompts.indexOf(message.text) < 2 ? "explicit" : "none");
  assert.deepEqual({ ...captureMetrics(db) }, {
    processed: 4, retry: 0, proposed: 0, deferred: 3, accepted: 0, dismissed: 0, pending: 3, pending_notified: 0,
  });
});

test("Decima retries truncated windows, keeps rules live and routes doubtful scores to review once", async t => {
  const dir = await mkdtemp(join(tmpdir(), "noesis-decima-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const requests = [];
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const part of req) data += part;
    const body = JSON.parse(data);
    requests.push(body);
    const correction = body.state.includes("Correction:");
    res.end(JSON.stringify({ model: body.model, state_truncated: requests.length === 1, answers: { decision:
      correction ? { choice: "none", probabilities: { none: 0.8, tentative: 0.1, explicit: 0.1 } }
        : { choice: "tentative", probabilities: { none: 0.35, tentative: 0.5, explicit: 0.15 } },
    } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const env = { NOESIS_OLLAYA_PORT: String(server.address().port), NOESIS_LAYA: "0" };
  const cmd = (...args) => run(args, dir, undefined, env);
  const prompts = ["Me inclino por las clases de danza.", "Correction: compramos el lote sur.", "La demo será el jueves."];
  for (const [i, text] of prompts.entries()) await hook(dir, "codex", turn("UserPromptSubmit", "private", String(i), text));
  await hook(dir, "codex", turn("Stop", "private", "end"));
  assert.equal(JSON.parse(await cmd("process")).processed, 1);
  assert.equal(JSON.parse(await cmd("status")).retry, 2);
  assert.equal(JSON.parse(await cmd("metrics")).processed, 1);
  assert.equal(requests.length, 1);
  assert.equal(JSON.parse(await cmd("process")).processed, 2);
  assert.equal(JSON.parse(await cmd("process")).processed, 0);
  assert.equal(JSON.parse(await cmd("status")).ready, 0);
  assert.deepEqual(requests.map(r => r.state), [0, 0, 1].map(i => `user: ${prompts[i]}`));
  assert.ok(requests.every(r => r.model === decimaModel && !JSON.stringify(r).includes("private")));
  const pending = JSON.parse(await cmd("notices", "codex"));
  assert.deepEqual(pending.map(row => row.value), prompts.slice(0, 2));
  assert.ok(pending.every(row => row.title.includes("revisar contexto")));
  await cmd("ack", "codex", String(pending[0].version));
  assert.deepEqual(JSON.parse(await cmd("metrics")), {
    processed: 3, retry: 0, proposed: 0, deferred: 2, accepted: 0, dismissed: 0, pending: 2, pending_notified: 1,
  });
  assert.equal(JSON.parse(await cmd("pending"))[0].value, prompts[0]);
  assert.equal(JSON.parse(await cmd("pending", String(pending[0].version)))[0].value, prompts[1]);
  await cmd("review", String(pending[0].version), "dismiss");
  await cmd("review", String(pending[1].version), "accept");
  assert.deepEqual(JSON.parse(await cmd("metrics")), {
    processed: 3, retry: 0, proposed: 0, deferred: 2, accepted: 1, dismissed: 1, pending: 0, pending_notified: 0,
  });
});

test("local Laya suggestions require review while rule-based decisions still work", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-laya-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const quote = "La interfaz del importador va a mostrar los errores por archivo.";
  const unrelated = "Hoy solo revisé mis notas de la reunión.";
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { model, state } = JSON.parse(body);
    requests.push(state);
    response.end(JSON.stringify({
      model, state_truncated: false, answers: { decision: { choice: state === `user: ${quote}` ? "explicit" : "none" } },
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const env = { NOESIS_LAYA: "1", NOESIS_OLLAYA_PORT: String(server.address().port) };
  const command = (args, event) => run(args, dataDir, event && JSON.stringify(event), env);

  for (const [id, prompt] of [
    ["laya", quote],
    ["rule", "Acordamos hacer la demo el viernes"],
    ["assent", "Sí, dale"],
    ["unrelated", unrelated],
  ]) {
    await command(["hook", "opencode"], turn("UserPromptSubmit", "laya-session", id, prompt));
  }
  await command(["hook", "opencode"], turn("Stop", "laya-session", "stop"));
  await command(["process"]);
  await command(["process"]);

  assert.deepEqual(requests, [`user: ${quote}`, `user: ${unrelated}`]);
  const [proposal] = JSON.parse(await command(["notices", "opencode"]));
  assert.equal(proposal.value, quote);
  const db = new DatabaseSync(join(dataDir, "context.sqlite"), { readOnly: true });
  try {
    assert.deepEqual(db.prepare("SELECT state FROM decision ORDER BY version").all().map((row) => row.state), ["pending", "current"]);
    assert.equal(db.prepare("SELECT quote FROM evidence WHERE version=?").get(proposal.version).quote, quote);
    assert.equal(db.prepare("SELECT count(*) AS count FROM turn WHERE prompt IS NOT NULL").get().count, 0);
    await command(["review", String(proposal.version), "accept"]);
    assert.equal(db.prepare("SELECT state FROM decision WHERE version=?").get(proposal.version).state, "current");
  } finally {
    db.close();
  }
});

test("capture, review and recover a deferred decision idempotently", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-vertical-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  await hook(dataDir, "opencode", turn("UserPromptSubmit", "demo-session", "friday", "Demo será el viernes"));
  await hook(dataDir, "opencode", turn("Stop", "demo-session", "friday"));
  await jsonCommand(["process"], dataDir);

  await hook(dataDir, "opencode", turn("UserPromptSubmit", "demo-session", "tentative", "Quizá la pasemos al lunes"));
  await hook(dataDir, "opencode", turn("Stop", "demo-session", "tentative"));
  await jsonCommand(["process"], dataDir);

  const queued = await jsonCommand(["notices", "opencode"], dataDir);
  assert.ok(Array.isArray(queued));
  assert.equal(queued.length, 1, "the tentative change should create a notice");
  const proposalId = queued[0].version ?? queued[0].id;
  assert.ok(proposalId !== undefined, "notice should identify the pending decision");

  const delivered = await jsonCommand(["notices", "opencode"], dataDir);
  assert.equal(delivered.length, 1, "the notice remains available until acknowledged");
  assert.equal(await run(["ack", "opencode", String(proposalId)], dataDir), "");
  assert.deepEqual(await jsonCommand(["notices", "opencode"], dataDir), []);

  await jsonCommand(["review", String(proposalId), "accept"], dataDir);
  const beforeProjection = await jsonCommand(["graph"], dataDir);
  assert.equal(beforeProjection.status, "stale", "review changes canonical state before graph projection");

  await jsonCommand(["process"], dataDir);
  const readyGraph = await jsonCommand(["graph"], dataDir);
  assert.equal(readyGraph.status, "ready");
  assert.deepEqual(readyGraph.edges, [{ version: proposalId, replaces: 1 }]);

  const persistedGraph = await stat(join(dataDir, "graph.grafeo"));
  assert.ok(persistedGraph.isFile());
  await stat(join(dataDir, "context.sqlite"));

  await jsonCommand(["process"], dataDir);
  assert.deepEqual(await jsonCommand(["graph"], dataDir), readyGraph, "recovery/replay must be idempotent");

  // Simulate a crash after the graph commit but before confirming its revision.
  const db = new DatabaseSync(join(dataDir, "context.sqlite"));
  try {
    db.exec("UPDATE projection SET applied=-1");
  } finally {
    db.close();
  }
  await jsonCommand(["process"], dataDir);
  assert.deepEqual(await jsonCommand(["graph"], dataDir), readyGraph, "reapplying an already committed edge must not duplicate it");
});

test("an actual graph write failure leaves the SQLite decision available for recovery", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-graph-failure-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const graphFile = join(dataDir, "graph.grafeo");
  await writeFile(graphFile, "synthetic invalid LadybugDB file");
  await hook(dataDir, "opencode", turn("UserPromptSubmit", "session", "message", "Acordamos hacer la demo el viernes"));
  await hook(dataDir, "opencode", turn("Stop", "session", "message"));
  await assert.rejects(run(["process"], dataDir), /exited 1/);
  assert.deepEqual(await jsonCommand(["graph"], dataDir), { status: "stale" });

  const db = new DatabaseSync(join(dataDir, "context.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT value FROM decision WHERE state='current'").get().value, "viernes");
  } finally {
    db.close();
  }
  await rm(graphFile);
  await jsonCommand(["process"], dataDir);
  assert.equal((await jsonCommand(["graph"], dataDir)).status, "ready");
});

test("hooks accept all harnesses, deduplicate stable IDs, and reject context-free assent", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-hooks-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  for (const [index, harness] of ["opencode", "claude", "codex", "kiro"].entries()) {
    const session = `session-${harness}`;
    const id = `decision-${harness}`;
    const ids = harness === "opencode" ? { message_id: id } : harness === "codex" ? { turn_id: id } : {};
    const submit = { hook_event_name: "UserPromptSubmit", session_id: session, prompt: `Acordamos que la revisión ${index} será el viernes`, ...ids };
    const stop = { hook_event_name: "Stop", session_id: session, ...ids };
    await hook(dataDir, harness, submit);
    await hook(dataDir, harness, submit);
    await hook(dataDir, harness, stop);
    await hook(dataDir, harness, stop);
  }
  await hook(dataDir, "kiro", turn("UserPromptSubmit", "assent-session", "assent", "sí, dale"));
  await hook(dataDir, "kiro", turn("UserPromptSubmit", "assent-session", "example", "Por ejemplo la demo será el lunes"));
  await hook(dataDir, "kiro", turn("Stop", "assent-session", "assent"));
  await hook(dataDir, "claude", {
    hook_event_name: "SessionEnd",
    session_id: "session-claude",
  });

  await jsonCommand(["process"], dataDir);
  const db = new DatabaseSync(join(dataDir, "context.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT count(*) AS count FROM decision").get().count, 4);
    assert.equal(db.prepare("SELECT count(*) AS count FROM evidence").get().count, 4);
    assert.equal(db.prepare("SELECT count(*) AS count FROM decision WHERE title LIKE '%dale%'").get().count, 0);
    assert.equal(db.prepare("SELECT count(*) AS count FROM turn WHERE prompt IS NOT NULL").get().count, 0);
  } finally {
    db.close();
  }
});

async function mcpClients(t, dataDir) {
  async function connect(name, versionNegotiation) {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cli, "mcp"],
      env: { ...process.env, NOESIS_DATA_DIR: dataDir },
    });
    const client = new Client({ name, version: "1.0.0" }, { versionNegotiation });
    await client.connect(transport);
    return { client, transport };
  }

  const legacy = await connect("synthetic-legacy-client", { mode: "legacy" });
  const modern = await connect("synthetic-modern-client", { mode: { pin: "2026-07-28" } });
  t.after(async () => {
    await Promise.allSettled([
      legacy.client.close(), modern.client.close(),
      legacy.transport.close(), modern.transport.close(),
    ]);
  });
  assert.equal(legacy.client.getProtocolEra(), "legacy");
  assert.equal(modern.client.getProtocolEra(), "modern");
  return { legacy, modern };
}

test("MCP follows a former choice to the current evidence across live clients", async t => {
  const dir = await mkdtemp(join(tmpdir(), "noesis-recovery-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { legacy: origin, modern: reader } = await mcpClients(t, dir);
  async function capture(id, text) {
    await hook(dir, "codex", turn("UserPromptSubmit", "origin", id, text));
    await hook(dir, "codex", turn("Stop", "origin", id));
    await jsonCommand(["process"], dir);
  }
  async function search(query, include_history = false) {
    const result = await reader.client.callTool({ name: "context_search", arguments: { query, include_history } });
    return result.structuredContent.results;
  }
  async function get(version) {
    const result = await reader.client.callTool({ name: "context_get", arguments: { version } });
    return result.structuredContent.decision;
  }

  const first = "We agreed to use SQLite for Atlas";
  const change = "Quizá usemos Postgres para Atlas";
  await capture("initial", first);
  const [initial] = await search("Atlas");
  assert.equal(initial.quote, first);
  await capture("change", change);
  const pending = await origin.client.callTool({ name: "context_pending", arguments: {} });
  const proposals = pending.structuredContent.results;
  assert.equal(proposals.length, 1);
  const proposal = proposals[0].version;
  assert.equal((await get(proposal)).current_version, initial.version);
  assert.deepEqual(await search("Atlas", true), [initial]);
  assert.deepEqual(await search("Postgres", true), []);

  await jsonCommand(["review", String(proposal), "accept"], dir);
  assert.equal((await jsonCommand(["metrics"], dir)).accepted, 1);
  assert.deepEqual(await search("SQLite"), []);
  const [former] = await search("SQLite", true);
  assert.equal(former.state, "historical");
  assert.equal(former.current_version, proposal);
  const current = await get(former.current_version);
  assert.equal(current.state, "current");
  assert.equal(current.value, "Postgres");
  assert.equal(current.evidence[0].quote, change);
  assert.equal(current.replaces, initial.version);
  assert.equal(current.accepted_at, (await get(initial.version)).ended_at);

  // A saved reference must resolve directly to today's choice, even after two changes.
  await capture("third", "Decidimos usar DuckDB para Atlas");
  const [next] = await jsonCommand(["pending"], dir);
  await jsonCommand(["review", String(next.version), "accept"], dir);
  assert.equal((await get(initial.version)).current_version, next.version);
  assert.equal((await search("SQLite", true))[0].current_version, next.version);
  assert.equal((await search("Atlas"))[0].replaces, proposal);
  const timeline = await search("Atlas", true);
  assert.equal(timeline.length, 3);
  const byVersion = new Map(timeline.map(hit => [hit.version, hit]));
  const latest = timeline.find(hit => hit.state === "current");
  const previous = byVersion.get(latest.replaces);
  assert.deepEqual([latest.quote, previous.quote, byVersion.get(previous.replaces).quote],
    ["Decidimos usar DuckDB para Atlas", change, first]);
  assert.deepEqual(await search("Orion", true), []);
  assert.equal(await get(999), null);
});

test("legacy and modern MCP clients share the CLI workspace database", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-mcp-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await hook(dataDir, "codex", turn("UserPromptSubmit", "mcp-session", "mcp-decision", "Acordamos que la demo será el viernes"));
  await hook(dataDir, "codex", turn("Stop", "mcp-session", "mcp-decision"));
  await jsonCommand(["process"], dataDir);
  const { legacy, modern } = await mcpClients(t, dataDir);

  const oldSearch = await legacy.client.callTool({
    name: "context_search",
    arguments: { query: "demo viernes", include_history: false },
  });
  const newSearch = await modern.client.callTool({
    name: "context_search",
    arguments: { query: "demo viernes", include_history: false },
  });
  const oldResults = oldSearch.structuredContent?.results;
  const newResults = newSearch.structuredContent?.results;
  assert.ok(Array.isArray(oldResults));
  assert.ok(Array.isArray(newResults));
  assert.ok(oldResults.length > 0);
  assert.equal(oldResults[0].value, "viernes");
  assert.deepEqual(newResults, oldResults, "separate MCP clients must query the same data store");

  const version = oldResults[0].version;
  const oldDecision = await legacy.client.callTool({
    name: "context_get",
    arguments: { version },
  });
  const newDecision = await modern.client.callTool({
    name: "context_get",
    arguments: { version },
  });
  assert.ok(oldDecision.structuredContent?.decision);
  assert.equal(oldDecision.structuredContent.decision.evidence[0].harness, "codex");
  assert.equal(oldDecision.structuredContent.decision.evidence[0].quote, "Acordamos que la demo será el viernes");
  assert.deepEqual(newDecision.structuredContent, oldDecision.structuredContent);
});

test("English and Spanish choices share one topic without conflating schedule decisions", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-choices-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await hook(dataDir, "codex", turn("UserPromptSubmit", "choices", "english", "We agreed to use SQLite for Noesis"));
  await hook(dataDir, "codex", turn("Stop", "choices", "english"));
  await hook(dataDir, "claude", turn("UserPromptSubmit", "changes", "spanish", "Quizá usemos LadybugDB para Noesis"));
  await hook(dataDir, "claude", turn("Stop", "changes", "spanish"));
  await hook(dataDir, "kiro", turn("UserPromptSubmit", "schedule", "date", "Noesis is scheduled for Friday"));
  await hook(dataDir, "kiro", turn("Stop", "schedule", "date"));
  await jsonCommand(["process"], dataDir);
  const db = new DatabaseSync(join(dataDir, "context.sqlite"), { readOnly: true });
  try {
    assert.deepEqual(
      db.prepare("SELECT value, state FROM decision ORDER BY version").all().map((row) => [row.value, row.state]),
      [["SQLite", "current"], ["LadybugDB", "pending"], ["viernes", "current"]],
    );
  } finally {
    db.close();
  }
});
