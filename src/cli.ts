#!/usr/bin/env node
import { runDoctor } from "./doctor.js";
import { harnessSchema, hookSchema } from "./decisions.js";
import { readGraph, updateGraph } from "./graph.js";
import { hookConfiguration, kiroNotice, runHarnessHook } from "./harness-hooks.js";
import { classifyWithLaya, eligibleForLaya, layaSuggestsDecision } from "./laya.js";
import { decimaClassifier } from "./decima.js";
import { classifyWindow, type Classifier } from "./system1.js";
import { acknowledgeNotice, captureMetrics, enqueuePrompt, notices, openStore, pendingDecisions, processTurns, providerMode, releaseTurns, reviewDecision, storageStatus } from "./storage.js";

const [command, arg, detail, ...extra] = process.argv.slice(2);
const usage = "Usage: noesis doctor | mcp [--repository-evidence] | integration <claude|codex|kiro> | status | metrics | pending [after-id] | process | review <id> <accept|dismiss> | graph | architecture | system1 [--laya|--decima]";

function versionId(value: string): number {
  const version = Number(value);
  if (!/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(version)) throw new Error("Invalid decision ID");
  return version;
}

async function readInput() {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 64 * 1024) throw new Error("Hook payload exceeds 64 KiB");
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function hookInput(kiro = false) {
  const data = await readInput();
  if (!data || typeof data !== "object") throw new Error("Invalid hook payload");
  if (kiro) {
    const aliases = new Map([
      ["agentSpawn", "SessionStart"], ["promptSubmit", "UserPromptSubmit"], ["agentStop", "Stop"],
    ]);
    data.hook_event_name = aliases.get(data.hook_event_name) ?? data.hook_event_name;
  }
  const parsed = hookSchema.safeParse(data);
  if (!parsed.success) throw new Error("Unsupported or incomplete hook payload");
  return parsed.data;
}

async function main() {
  if (command === "system1" && !detail && (!arg || arg === "--laya" || arg === "--decima")) {
    try {
      const classify = arg === "--decima" ? decimaClassifier(AbortSignal.timeout(8000)) : arg ? classifyWithLaya : undefined;
      console.log(JSON.stringify(await classifyWindow(await readInput(), classify)));
      return 0;
    } catch {
      console.error("System 1: invalid window or unavailable classifier.");
      return 1;
    }
  }
  if (command === "architecture") {
    return (await import("./repository-cli.js")).runRepositoryCli(process.argv.slice(3));
  }
  if (extra.length || (command !== undefined && !["--help", "doctor", "mcp", "hook", "harness-hook", "integration", "kiro-notice", "status", "metrics", "pending", "process", "review", "notices", "ack", "graph"].includes(command))) {
    console.error(usage);
    return 2;
  }
  if (command === undefined || command === "--help") {
    console.log(usage);
    return 0;
  }
  if (command === "doctor" && !arg) return runDoctor();
  if (command === "mcp" && (!arg || arg === "--repository-evidence") && !detail) {
    (await import("./mcp.js")).startMcp(arg === "--repository-evidence");
    return 0;
  }
  if ((command === "harness-hook" || command === "integration") && arg && !detail) {
    const harness = harnessSchema.exclude(["opencode"]).parse(arg);
    if (command === "integration") console.log(JSON.stringify(hookConfiguration(harness), null, 2));
    else if (process.env.NOESIS_INTERNAL !== "1") {
      try {
        runHarnessHook(harness, await hookInput(harness === "kiro"));
      } catch {
        console.error("Noesis: hook could not be processed; check the payload and local store.");
      }
    }
    return 0;
  }
  if (command === "kiro-notice" && !arg) {
    console.log(JSON.stringify(kiroNotice()));
    return 0;
  }
  const db = openStore();
  try {
    if (command === "hook" && arg && !detail) {
      const harness = harnessSchema.parse(arg);
      const event = await hookInput();
      if (process.env.NOESIS_INTERNAL !== "1") {
        if (event.hook_event_name === "UserPromptSubmit") enqueuePrompt(db, harness, event);
        else if (event.hook_event_name !== "SessionStart") releaseTurns(db, harness, event);
      }
    } else if (command === "process" && !arg) {
      const mode = providerMode();
      const deadline = AbortSignal.timeout(8_000);
      const classify: Classifier | undefined = mode === "decima" ? decimaClassifier(deadline)
        : mode === "laya" ? async messages => {
          const prompt = messages.at(-1)!.text;
          return eligibleForLaya(prompt) && await layaSuggestsDecision(prompt, process.env.NOESIS_OLLAYA_PORT ?? "11435", deadline)
            ? "tentative" : "none";
        } : undefined;
      let processed = 0;
      let after = 0;
      let unavailable = false;
      let retry = false;
      for (let i = 0; i < 4; i++) {
        const batch = await processTurns(db, classify, retry, after, unavailable);
        processed += batch.processed;
        unavailable ||= batch.unavailable;
        after = batch.after;
        if (batch.scanned < 25) {
          if (retry || unavailable || !classify) break;
          retry = true;
          after = 0;
        }
      }
      if (unavailable) console.error(`Noesis: ${mode} no disponible; trabajo pendiente para reintento.`);
      await updateGraph(db);
      console.log(JSON.stringify({ processed }));
    } else if (command === "review" && arg && (detail === "accept" || detail === "dismiss")) {
      console.log(JSON.stringify(reviewDecision(db, versionId(arg), detail === "accept")));
    } else if (command === "notices" && arg && !detail) {
      console.log(JSON.stringify(notices(db, harnessSchema.parse(arg))));
    } else if (command === "ack" && arg && detail) {
      acknowledgeNotice(db, harnessSchema.parse(arg), versionId(detail));
    } else if (command === "graph" && !arg) {
      console.log(JSON.stringify(await readGraph(db)));
    } else if (command === "metrics" && !arg && !detail) {
      console.log(JSON.stringify(captureMetrics(db)));
    } else if (command === "pending" && !detail) {
      console.log(JSON.stringify(pendingDecisions(db, arg ? versionId(arg) : 0)));
    } else if (command === "status" && !arg) {
      console.log(JSON.stringify(storageStatus(db)));
    } else {
      console.error(usage);
      return 2;
    }
    return 0;
  } finally {
    db.close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
