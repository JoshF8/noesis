import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { runBenchmark } from "./system1.mjs";
import { classifyWindow } from "../dist/system1.js";

const checkpoints = {
  "laya:multilingual": {
    manifest: "2840506e1f978aeb696a6f84af43ecc7fca95754cb63a67bafe6132532d384eb",
    weightsRevision: "aa8c91ca088ec597df95a0d1c76b3063cb2ae5e8",
  },
  "decima:small": {
    manifest: "ae8ba9b80ee181b6c10f8199870e5fca984f187d8ffa7880ab9cb728957a93a3",
    weightsRevision: "2e7f4d0757df0215f48f2a9b2b589e1f3a6348ed",
  },
  "decima:base": {
    manifest: "04092c1005aefaa65400483b23a264afe11ac617b644c081b3e8dc2badba5bd9",
    weightsRevision: "2468005d5e48e95eb74072c32a6d9df164578071",
  },
  "decima:agent": {
    manifest: "e14e614ce4ab1ae2e7a0f1203b91e4d38fb645d100202726abe59f78e2c0077b",
    weightsRevision: "652d90ac9d33088edd730692c95f1da381cb9174",
  },
};

const [model, binary, store, split = "dev", mode = "direct", format = "choice"] = process.argv.slice(2);
const checkpoint = Object.hasOwn(checkpoints, model) ? checkpoints[model] : undefined;
if (!checkpoint || !binary || !store || !["choice", "binary"].includes(format) || !["direct", "hybrid"].includes(mode)) {
  throw new Error("Usage: node benchmark/ollaya-cpu.mjs <model> <ollaya-binary> <model-store> [dev|eval|all] [direct|hybrid] [choice|binary]");
}

const choiceQuestions = {
  decision: {
    type: "choice",
    instructions: "Classify the final user message using previous turns as context. A final assistant message alone is not a user decision.",
    criteria: {
      none: "No decision candidate supported by the user: a question, negation, fictional example, unapproved assistant suggestion, or assent with no proposal in the window.",
      tentative: "The user tentatively favors a specific option or schedule, but has not confirmed it.",
      explicit: "The user clearly states a specific choice or schedule as settled, or expressly approves a specific proposal in the window.",
    },
  },
};
const binaryQuestions = {
  direct: {
    type: "noul",
    instructions: "Does the final user message itself state a specific choice or schedule as settled?",
    criteria: {
      true: "The message itself names the actual choice or schedule and presents it as decided.",
      false: "The message contains no settled choice or schedule of its own: a question, negation, tentative plan, fictional example, bare assent, or assistant-only text.",
    },
  },
  approval: {
    type: "noul",
    instructions: "Does the final user message accept a specific proposal made earlier in this conversation?",
    criteria: {
      true: "An earlier message proposes an actual choice or schedule and the user accepts that proposal.",
      false: "There is no earlier concrete proposal that the user accepts: no proposal, an unapproved suggestion, an acknowledgment, a rejection, or assent to something other than a decision.",
    },
  },
  tentative: {
    type: "noul",
    instructions: "Does the final user message tentatively favor a specific choice or schedule?",
    criteria: {
      true: "The user puts forward or favors an actual option or schedule while leaving it unconfirmed.",
      false: "There is no tentative choice from the user: a settled decision, a question, a fictional example, a conditional scenario without a preference, or an assistant-only suggestion.",
    },
  },
};
const questions = format === "binary" ? binaryQuestions : choiceQuestions;
const binaryThreshold = 0.5;
const scoresByWindow = [];

function classifyAnswers(answers) {
  if (format === "choice") return answers.decision.choice;
  const scores = Object.fromEntries(Object.keys(binaryQuestions).map((id) => [id, answers[id]?.noul]));
  if (!Object.values(scores).every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new Error("Ollaya did not return all three binary scores in [0, 1]");
  }
  scoresByWindow.push(scores);
  if (scores.direct >= binaryThreshold || scores.approval >= binaryThreshold) return "explicit";
  return scores.tentative >= binaryThreshold ? "tentative" : "none";
}

// Avoid reusing an existing user daemon and measuring the wrong process tree.
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const host = `127.0.0.1:${probe.address().port}`;
await new Promise(resolve => probe.close(resolve));
const threads = 4;
const name = `${model}@sha256:${checkpoint.manifest}`;
const baseUrl = `http://${host}`;
const daemon = spawn(binary, ["serve"], {
  env: {
    ...process.env, OLLAYA_HOST: host, OLLAYA_MODELS: store, OLLAYA_DEVICE: "cpu",
    OLLAYA_THREADS: String(threads), OLLAYA_MAX_LOADED_MODELS: "1", OLLAYA_KEEP_ALIVE: "-1",
  },
  stdio: ["ignore", "ignore", "inherit"],
});

async function request(path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...(body && {
      method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
    }),
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`Ollaya ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

function sampleRssKiB() {
  const rows = execFileSync("ps", ["-e", "-o", "pid=,ppid=,rss="], { encoding: "utf8" })
    .trim().split("\n").map((line) => line.trim().split(/\s+/u).map(Number));
  const tree = [daemon.pid];
  for (const pid of tree) {
    for (const [child, parent] of rows) {
      if (parent === pid) tree.push(child);
    }
  }
  return rows.reduce((sum, [pid, , rss]) =>
    sum + (pid === process.pid || tree.includes(pid) ? rss : 0), 0);
}

const latencies = [];
let peakRssKiB = 0;
let sampler;
try {
  await once(daemon, "spawn");
  // Check local readiness without warming the model.
  for (let attempt = 0; attempt < 50; attempt++) {
    if (daemon.exitCode !== null) throw new Error(`Ollaya exited with status ${daemon.exitCode}`);
    const response = await fetch(baseUrl, { signal: AbortSignal.timeout(500) }).catch(() => null);
    if (response?.ok) {
      await response.text();
      break;
    }
    if (attempt === 49) throw new Error("Ollaya did not become ready");
    await delay(100);
  }
  const { version } = await request("/api/version");
  if (daemon.exitCode !== null) throw new Error("Ollaya daemon exited during startup");
  const { digest } = await request("/api/show", { model: name });
  if (digest !== checkpoint.manifest) throw new Error(`Unexpected manifest for ${model}: ${digest}`);

  sampler = setInterval(() => { peakRssKiB = Math.max(peakRssKiB, sampleRssKiB()); }, 200);
  async function infer(messages) {
      const state = messages.map(({ role, text }) => `${role}: ${text}`).join("\n");
      const start = performance.now();
      const result = await request("/api/decide", { model: name, state, questions });
      latencies.push(performance.now() - start);
      if (result.state_truncated !== false || result.model !== name) throw new Error("Unexpected model or truncated window");
      return classifyAnswers(result.answers);
  }
  const report = await runBenchmark({
    name: `${mode}:${name}`,
    classify: mode === "direct" ? infer : async messages => (await classifyWindow(messages, infer)).kind,
  }, { split, timing: true });
  peakRssKiB = Math.max(peakRssKiB, sampleRssKiB());
  const { models } = await request("/api/ps");
  const loadedModel = models.find((entry) => entry.digest === checkpoint.manifest);
  if (!loadedModel) throw new Error(`Ollaya did not report loaded model ${model}`);
  const [coldMs, ...warmMs] = latencies;
  warmMs.sort((a, b) => a - b);
  const percentile = (fraction) => warmMs[Math.ceil(fraction * warmMs.length) - 1];
  const experiment = {
    runtime: `Ollaya ${version}`,
    weightsRevision: checkpoint.weightsRevision,
    device: "cpu",
    threads,
    precision: loadedModel.details.quantization_level,
    cpu: execFileSync("lscpu", { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } })
      .match(/^Model name:\s*(.+)$/mu)?.[1],
    platform: execFileSync("uname", ["-srm"], { encoding: "utf8" }).trim(),
    format,
    mode,
    questions,
    policy: format === "choice"
      ? "argmax (no abstention threshold)"
      : "direct or approval passes → explicit; otherwise tentative passes → tentative; otherwise none",
    ...(format === "binary" && { binaryThreshold, scoresByWindow }),
    requests: latencies.length,
    coldMs,
    warmP50Ms: percentile(0.50),
    warmP95Ms: percentile(0.95),
    sampledPeakRssKiB: peakRssKiB,
    rssSampleIntervalMs: 200,
  };
  console.log(JSON.stringify({ ...report, experiment }, null, 2));
} finally {
  clearInterval(sampler);
  if (daemon.pid && daemon.exitCode === null && daemon.signalCode === null) {
    const exited = once(daemon, "exit");
    daemon.kill();
    await exited;
  }
}
