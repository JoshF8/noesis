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

async function checkLadybug(path: string): Promise<string> {
  const { Database, Connection } = await import("@ladybugdb/core");
  const database = new Database(path, 64 * 1024 * 1024);

  try {
    const connection = new Connection(database, 1);

    try {
      const result = await connection.query(`
        CREATE NODE TABLE Context(id STRING, PRIMARY KEY (id));
        CREATE REL TABLE Supports(FROM Context TO Context);
        CREATE (:Context {id: 'source'});
        CREATE (:Context {id: 'decision'});
        MATCH (source:Context {id: 'source'}), (decision:Context {id: 'decision'})
        CREATE (source)-[:Supports]->(decision);
      `);
      for (const queryResult of Array.isArray(result) ? result : [result]) {
        queryResult.close();
      }
    } finally {
      await connection.close();
    }
  } finally {
    await database.close();
  }

  const reopened = new Database(path, 64 * 1024 * 1024, undefined, true);
  try {
    const reader = new Connection(reopened, 1);
    try {
      const result = await reader.query(
        "MATCH (:Context {id: 'source'})-[:Supports]->(decision:Context) RETURN decision.id AS id",
      );
      const results = Array.isArray(result) ? result : [result];
      try {
        assert.equal(results.length, 1);
        const rows = await results[0].getAll();
        assert.deepEqual(rows.map((row) => row.id), ["decision"]);
      } finally {
        for (const queryResult of results) {
          queryResult.close();
        }
      }
    } finally {
      await reader.close();
    }
    return `${Database.getVersion()} · persistent graph traversal`;
  } finally {
    await reopened.close();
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
      { name: "LadybugDB", run: checkLadybug, path: join(directory, "doctor.lbug") },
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
