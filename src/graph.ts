import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { dataDirectory } from "./storage.js";

const graphPath = () => join(dataDirectory(), "graph.grafeo");

function revision(db: DatabaseSync) {
  const row = db.prepare("SELECT revision, applied FROM projection WHERE singleton=1").get()!;
  return { revision: Number(row.revision), applied: Number(row.applied) };
}

export async function updateGraph(db: DatabaseSync): Promise<void> {
  const { GrafeoDB } = await import("@grafeo-db/js");
  // A separate SQLite transaction serializes graph writers and prevents an
  // older snapshot from overwriting a newer one. Canonical commits precede it.
  db.exec("BEGIN IMMEDIATE");
  try {
    const state = revision(db);
    if (state.revision !== state.applied || !existsSync(graphPath())) {
      const graph = GrafeoDB.create(graphPath());
      try {
        await graph.execute("CREATE INDEX IF NOT EXISTS decision_version FOR (node:Decision) ON (node.version)");
        await graph.execute("CREATE INDEX IF NOT EXISTS topic_name FOR (node:Topic) ON (node.name)");
        const tx = graph.beginTransaction();
        try {
          await tx.execute("MATCH (:Topic)-[relation:Current]->(:Decision) DELETE relation");
          for (const row of db.prepare("SELECT version, topic FROM decision WHERE state='current'").iterate()) {
            await tx.execute(`
              MERGE (topic:Topic {name: $topic})
              MERGE (decision:Decision {version: $version})
              MERGE (topic)-[:Current]->(decision)
            `, { topic: row.topic, version: BigInt(Number(row.version)) });
          }
          for (const row of db.prepare("SELECT version, replaces FROM decision WHERE replaces IS NOT NULL").iterate()) {
            await tx.execute(`
              MERGE (newer:Decision {version: $version})
              MERGE (older:Decision {version: $previous})
              MERGE (newer)-[:Supersedes]->(older)
            `, { version: BigInt(Number(row.version)), previous: BigInt(Number(row.replaces)) });
          }
          tx.commit();
        } catch (error) {
          tx.rollback();
          throw error;
        }
      } finally {
        graph.close();
      }
      db.prepare("UPDATE projection SET applied=?").run(state.revision);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export async function readGraph(db: DatabaseSync) {
  const state = revision(db);
  if (state.revision !== state.applied || !existsSync(graphPath())) return { status: "stale" };
  const { GrafeoDB } = await import("@grafeo-db/js");
  try {
    const graph = GrafeoDB.openReadOnly(graphPath());
    try {
      const result = await graph.execute(`
        MATCH (newer:Decision)-[:Supersedes]->(older:Decision)
        RETURN newer.version AS version, older.version AS replaces ORDER BY version LIMIT 50
      `);
      const edges = result.rows().map(([version, replaces]) => ({ version: Number(version), replaces: Number(replaces) }));
      const afterward = revision(db);
      if (afterward.revision !== state.revision || afterward.applied !== state.applied) return { status: "stale" };
      return { status: "ready", edges };
    } finally {
      graph.close();
    }
  } catch {
    return { status: "unavailable" };
  }
}
