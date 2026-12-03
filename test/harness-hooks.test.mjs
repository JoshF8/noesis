import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const cli = resolve("dist/cli.js");

async function run(args, dataDir, input, extraEnv = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      env: { ...process.env, NOESIS_DATA_DIR: dataDir, ...extraEnv },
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
    child.stdin.end(input);
  });
}

async function json(args, dataDir, input, env) {
  const output = await run(args, dataDir, input, env);
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`Expected JSON from noesis ${args.join(" ")}; received: ${output}`);
  }
}

function event(name, session, prompt, extra = {}) {
  return JSON.stringify({
    hook_event_name: name,
    session_id: session,
    ...(prompt === undefined ? {} : { prompt }),
    ...extra,
  });
}

async function waitForNotices(dataDir, harness) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await json(["notices", harness], dataDir);
    if (result.length) return result;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  assert.fail(`Timed out waiting for ${harness} notice`);
}

async function waitForGraph(dataDir) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if ((await json(["graph"], dataDir)).status === "ready") return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  assert.fail("Timed out waiting for projection");
}

test("harness-hook captures synthetic Claude, Codex and Kiro prompts and releases on Stop", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-harness-hooks-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  // Claude intentionally has no turn ID; the harness adapter must derive a stable key.
  const claude = await run(["harness-hook", "claude"], dataDir,
    event("UserPromptSubmit", "claude-session", "Acordamos que la entrega será el viernes"));
  assert.equal(claude, "", "Claude should emit no notice output when none is pending");

  // Codex provides turn_id, and Stop releases staged work to its detached processor.
  await run(["harness-hook", "codex"], dataDir,
    event("UserPromptSubmit", "codex-session", "La revisión será el lunes", { turn_id: "codex-turn-1" }));
  await run(["harness-hook", "codex"], dataDir,
    event("Stop", "codex-session", undefined, { turn_id: "codex-turn-1" }));

  // Kiro may omit prompt in its event payload and provide it through USER_PROMPT.
  await run(["harness-hook", "kiro"], dataDir,
    event("UserPromptSubmit", "kiro-session", undefined), { USER_PROMPT: "La reunión será el martes" });
  await run(["harness-hook", "kiro"], dataDir,
    event("Stop", "kiro-session"));

  const deadline = Date.now() + 5000;
  let dbReady = false;
  while (!dbReady && Date.now() < deadline) {
    const state = await json(["graph"], dataDir);
    dbReady = state.status === "ready";
    if (!dbReady) await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  assert.ok(dbReady, "Stop should wake processing and project captured synthetic decisions");
  assert.equal((await json(["notices", "claude"], dataDir)).length, 0);
});

test("pending changes are delivered once as harness JSON; internal hooks and notices are suppressed", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-harness-notices-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  await run(["harness-hook", "claude"], dataDir,
    event("UserPromptSubmit", "notice-session", "Acordamos que la demo será el viernes"));
  await run(["harness-hook", "claude"], dataDir,
    event("Stop", "notice-session"));
  await waitForGraph(dataDir);

  await run(["harness-hook", "claude"], dataDir,
    event("UserPromptSubmit", "notice-session", "Quizá la pasemos al lunes"));
  await run(["harness-hook", "claude"], dataDir,
    event("Stop", "notice-session"));
  const pending = await waitForNotices(dataDir, "claude");
  const proposal = pending[0];

  const delivered = await json(["harness-hook", "claude"], dataDir,
    event("SessionStart", "notice-session"));
  assert.equal(typeof delivered.systemMessage, "string");
  assert.ok(delivered.systemMessage.length > 0);
  const afterDelivery = await json(["notices", "claude"], dataDir);
  assert.equal(afterDelivery.length, 0, "delivery must acknowledge the notice");

  const internal = await run(["harness-hook", "claude"], dataDir,
    event("UserPromptSubmit", "internal-session", "Acordamos que el examen será el jueves"),
    { NOESIS_INTERNAL: "1" });
  assert.equal(internal, "");
  const internalNotice = await json(["kiro-notice"], dataDir, undefined, { NOESIS_INTERNAL: "1" });
  assert.deepEqual(internalNotice, { skip: true });

  // Review syntax is intercepted before capture/delegation and resolves the proposal.
  const review = await json(["harness-hook", "claude"], dataDir,
    event("UserPromptSubmit", "notice-session", `noesis review ${proposal.version} accept`));
  assert.match(review.systemMessage, /revisión registrada/u);
  const db = await json(["notices", "claude"], dataDir);
  assert.deepEqual(db, []);
  await waitForGraph(dataDir);
});

test("Kiro notice command returns skip or a pending question with options", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "noesis-kiro-notice-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  assert.deepEqual(await json(["kiro-notice"], dataDir), { skip: true });
  await run(["harness-hook", "kiro"], dataDir,
    event("UserPromptSubmit", "kiro-notice-session", "Acordamos que la entrega será el viernes"));
  await run(["harness-hook", "kiro"], dataDir,
    event("Stop", "kiro-notice-session"));
  await waitForGraph(dataDir);
  await run(["harness-hook", "kiro"], dataDir,
    event("UserPromptSubmit", "kiro-notice-session", "Quizá la pasemos al lunes"));
  await run(["harness-hook", "kiro"], dataDir,
    event("Stop", "kiro-notice-session"));
  await waitForNotices(dataDir, "kiro");

  const notice = await json(["kiro-notice"], dataDir);
  assert.equal(typeof notice.question, "string");
  assert.ok(Array.isArray(notice.options));
  assert.ok(notice.options.length > 0);
});
