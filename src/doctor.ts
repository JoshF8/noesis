import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function checkSqlite(path: string): Promise<string> {
  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(path);

  try {
    assert.equal(database.prepare("PRAGMA journal_mode = WAL").get()?.journal_mode, "wal");
    database.exec(`
      CREATE VIRTUAL TABLE evidence USING fts5(text, tokenize='unicode61 remove_diacritics 2');
      INSERT INTO evidence VALUES ('Decisión confirmada');
    `);
    const reader = new DatabaseSync(path, { readOnly: true });

    try {
      database.exec("BEGIN IMMEDIATE; INSERT INTO evidence VALUES ('Cambio pendiente');");
      const search = reader.prepare("SELECT text FROM evidence WHERE evidence MATCH ?");
      assert.equal(search.get("decision")?.text, "Decisión confirmada");
      assert.equal(search.get("pendiente"), undefined);
      database.exec("ROLLBACK;");
    } finally {
      reader.close();
    }

    return `${database.prepare("SELECT sqlite_version() AS version").get()?.version} · FTS5, WAL`;
  } finally {
    database.close();
  }
}

async function checkGrafeo(path: string): Promise<string> {
  const { GrafeoDB } = await import("@grafeo-db/js");
  const database = GrafeoDB.create(path);
  try {
    await database.execute("INSERT (:Context {id: 'source'})-[:Supports]->(:Context {id: 'decision'})");
  } finally {
    database.close();
  }
  const reopened = GrafeoDB.openReadOnly(path);
  try {
    const result = await reopened.execute(
      "MATCH (:Context {id: 'source'})-[:Supports]->(decision:Context) RETURN decision.id AS id",
    );
    assert.deepEqual(result.rows(), [["decision"]]);
    return "persistent graph traversal";
  } finally {
    reopened.close();
  }
}

export async function runDoctor(): Promise<number> {
  console.log(`Node ${process.version} · ${process.platform}/${process.arch}`);

  let directory: string | undefined;
  let exitCode = 0;

  try {
    directory = await mkdtemp(join(tmpdir(), "noesis-doctor-"));
    const checks = [
      { name: "SQLite", run: checkSqlite, path: join(directory, "doctor.sqlite") },
      { name: "Grafeo", run: checkGrafeo, path: join(directory, "doctor.grafeo") },
    ];

    for (const check of checks) {
      try {
        console.log(`${check.name}: OK · ${await check.run(check.path)}`);
      } catch (error) {
        console.error(`${check.name}: FAIL · ${error instanceof Error ? error.message : String(error)}`);
        exitCode = 1;
      }
    }
  } catch (error) {
    console.error(`Doctor: FAIL · ${error instanceof Error ? error.message : String(error)}`);
    exitCode = 1;
  } finally {
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true });
      } catch (error) {
        console.error(`Doctor cleanup: FAIL · ${error instanceof Error ? error.message : String(error)}`);
        exitCode = 1;
      }
    }
  }

  return exitCode;
}
