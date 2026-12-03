import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { dataDirectory, transaction } from "./storage.js";

const graphPath = () => join(dataDirectory(), "graph.lbug");
const bufferSize = 64 * 1024 * 1024;

function revision(db: DatabaseSync) {
  const row = db.prepare("SELECT revision, applied FROM projection WHERE singleton=1").get()!;
  return { revision: Number(row.revision), applied: Number(row.applied) };
}

export async function updateGraph(db: DatabaseSync): Promise<void> {
  const { Database, Connection } = await import("@ladybugdb/core");
  // A separate SQLite transaction serializes graph writers and prevents an
  // older snapshot from overwriting a newer one. Canonical commits precede it.
  db.exec("BEGIN IMMEDIATE");
  try {
    const state = revision(db);
    if (state.revision !== state.applied || !existsSync(graphPath())) {
      const graph = new Database(graphPath(), bufferSize);
      try {
        const connection = new Connection(graph, 1);
        try {
          const query = async (statement: string) => {
            const result = await connection.query(statement);
            for (const item of Array.isArray(result) ? result : [result]) item.close();
          };
          await query(`
            CREATE NODE TABLE IF NOT EXISTS Decision(version INT64, PRIMARY KEY(version));
            CREATE REL TABLE IF NOT EXISTS Supersedes(FROM Decision TO Decision);
            CREATE NODE TABLE IF NOT EXISTS Topic(name STRING, PRIMARY KEY(name));
            CREATE REL TABLE IF NOT EXISTS Current(FROM Topic TO Decision);
          `);
          const record = await connection.prepare(`
            MERGE (topic:Topic {name: $topic})
            MERGE (decision:Decision {version: $version})
            MERGE (topic)-[:Current]->(decision)
          `);
          const history = await connection.prepare(`
            MERGE (current:Decision {version: $version})
            MERGE (previous:Decision {version: $previous})
            MERGE (current)-[:Supersedes]->(previous)
          `);
          if (!record.isSuccess() || !history.isSuccess()) throw new Error("Cannot prepare graph update");
          await query("BEGIN TRANSACTION;");
          try {
            await query("MATCH (:Topic)-[relation:Current]->(:Decision) DELETE relation");
            for (const row of db.prepare("SELECT version, topic FROM decision WHERE state='current'").iterate()) {
              const result = await connection.execute(record, { topic: String(row.topic), version: BigInt(Number(row.version)) });
              for (const item of Array.isArray(result) ? result : [result]) item.close();
            }
            for (const row of db.prepare("SELECT version, replaces FROM decision WHERE replaces IS NOT NULL").iterate()) {
              const result = await connection.execute(history, { version: BigInt(Number(row.version)), previous: BigInt(Number(row.replaces)) });
              for (const item of Array.isArray(result) ? result : [result]) item.close();
            }
            await query("COMMIT;");
          } catch (error) {
            await query("ROLLBACK;").catch(() => undefined);
            throw error;
          }
        } finally {
          await connection.close();
        }
      } finally {
        await graph.close();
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
  const { Database, Connection } = await import("@ladybugdb/core");
  try {
    const graph = new Database(graphPath(), bufferSize, undefined, true);
    try {
      const reader = new Connection(graph, 1);
      try {
        const result = await reader.query(`
          MATCH (newer:Decision)-[:Supersedes]->(older:Decision)
          RETURN newer.version AS version, older.version AS replaces ORDER BY version LIMIT 50
        `);
        const results = Array.isArray(result) ? result : [result];
        try {
          const edges = (await results[0].getAll()).map((row) => ({
            version: Number(row.version), replaces: Number(row.replaces),
          }));
          const afterward = revision(db);
          if (afterward.revision !== state.revision || afterward.applied !== state.applied) return { status: "stale" };
          return { status: "ready", edges };
        } finally {
          for (const item of results) item.close();
        }
      } finally {
        await reader.close();
      }
    } finally {
      await graph.close();
    }
  } catch {
    return { status: "unavailable" };
  }
}
