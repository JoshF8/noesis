import assert from "node:assert/strict";
import { mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { readGraph, updateGraph } from "./dist/graph.js";
import { openStore, transaction } from "./dist/storage.js";

const base = resolve(process.argv[2]);
const repetitions = 7;
const results = [];

function timings(samples) {
  samples.sort((a, b) => a - b);
  return {
    samples: samples.length,
    p50Ms: samples[Math.ceil(samples.length / 2) - 1],
    p95Ms: samples[Math.ceil(samples.length * 0.95) - 1],
  };
}

for (const topics of [50, 500]) {
  const directory = await mkdtemp(join(base, "noesis-graph-bench-"));
  process.env.NOESIS_DATA_DIR = directory;
  const db = openStore();
  try {
    const insert = db.prepare("INSERT INTO decision(version, topic, title, value, state, replaces, recorded_at) VALUES (?, ?, ?, 'example', ?, ?, '2026-12-04')");
    const nextRevision = db.prepare("UPDATE projection SET revision=revision+1");
    const age = db.prepare("UPDATE decision SET state='historical' WHERE version=?");
    const expected = Array.from({ length: 50 }, (_, i) => i + 1 + topics)
      .map((version) => ({ version, replaces: version - topics }));
    transaction(db, () => {
      for (let round = 0; round < 5; round++) {
        for (let i = 1; i <= topics; i++) {
          insert.run(round * topics + i, `topic-${i}`, `Topic ${i}`, round === 4 ? "current" : "historical",
            round === 0 ? null : (round - 1) * topics + i);
        }
      }
      nextRevision.run();
    });
    assert.deepEqual(await readGraph(db), { status: "stale" });
    const start = performance.now();
    await updateGraph(db);
    const initialMs = performance.now() - start;
    assert.deepEqual(await readGraph(db), { status: "ready", edges: expected });

    const updates = [];
    const reads = [];
    let version = 5 * topics;
    for (let i = 0; i < repetitions; i++) {
      transaction(db, () => {
        age.run(version);
        insert.run(version + 1, `topic-${topics}`, `Topic ${topics}`, "current", version++);
        nextRevision.run();
      });
      assert.deepEqual(await readGraph(db), { status: "stale" });
      const updateStart = performance.now();
      await updateGraph(db);
      updates.push(performance.now() - updateStart);
      const readStart = performance.now();
      const result = await readGraph(db);
      reads.push(performance.now() - readStart);
      assert.deepEqual(result, { status: "ready", edges: expected });
    }
    db.exec("UPDATE projection SET applied=-1");
    await updateGraph(db);
    assert.deepEqual(await readGraph(db), { status: "ready", edges: expected });
    const graphFile = (await readdir(directory)).find((name) => /^graph\.(?:lbug|grafeo)$/u.test(name));
    assert.ok(graphFile);
    const path = join(directory, graphFile);
    const graphBytes = (await stat(path)).size;
    await rename(path, join(directory, "previous-projection"));
    assert.deepEqual(await readGraph(db), { status: "stale" });
    const rebuildStart = performance.now();
    await updateGraph(db);
    const rebuildMs = performance.now() - rebuildStart;
    assert.deepEqual(await readGraph(db), { status: "ready", edges: expected });
    results.push({
      topics, initialVersions: 5 * topics, initialMs, update: timings(updates), read: timings(reads),
      rebuildMs, graphBytes,
    });
  } finally {
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
}

console.log(JSON.stringify({
  node: process.version, platform: process.platform, peakProcessRssKiB: process.resourceUsage().maxRSS,
  results,
}, null, 2));
