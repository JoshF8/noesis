import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { canonical, digest, extractDecision, searchTerm, type Harness, type Hook } from "./decisions.js";
import { eligibleForLaya } from "./laya.js";

export function dataDirectory(): string {
  const override = process.env.NOESIS_DATA_DIR;
  if (override !== undefined) {
    if (!isAbsolute(override)) throw new Error("NOESIS_DATA_DIR must be an absolute path");
    return override;
  }
  if (process.platform === "win32") {
    return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Noesis");
  }
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "Noesis");
  const xdg = process.env.XDG_DATA_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "share"), "noesis");
}

export function transaction<T>(database: DatabaseSync, run: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function openStore(): DatabaseSync {
  const directory = dataDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, "context.sqlite"), { timeout: 1500 });
  try {
    const version = () => db.prepare("PRAGMA user_version").get()?.user_version;
    if (version() !== 2) {
      db.exec("PRAGMA journal_mode = WAL");
      transaction(db, () => {
        const current = version();
        if (current === 2) return;
        if (current !== 0 && current !== 1) throw new Error("Unsupported Noesis database version");
        if (current === 0) db.exec(`
          CREATE TABLE turn (
            seq INTEGER PRIMARY KEY, harness TEXT NOT NULL, session TEXT NOT NULL, external_id TEXT NOT NULL,
            prompt TEXT, ready INTEGER NOT NULL DEFAULT 0, topic TEXT,
            UNIQUE(harness, session, external_id)
          ) STRICT;
          CREATE INDEX turn_lookup ON turn(harness, session, seq);
          CREATE INDEX turn_pending ON turn(ready, seq) WHERE prompt IS NOT NULL;
          CREATE TABLE decision (
            version INTEGER PRIMARY KEY, topic TEXT NOT NULL, title TEXT NOT NULL, value TEXT NOT NULL,
            state TEXT NOT NULL CHECK(state IN ('current','historical','pending','dismissed')),
            replaces INTEGER REFERENCES decision(version), expected INTEGER REFERENCES decision(version),
            recorded_at TEXT NOT NULL, accepted_at TEXT, ended_at TEXT
          ) STRICT;
          CREATE UNIQUE INDEX current_topic ON decision(topic) WHERE state = 'current';
          CREATE TABLE evidence (
            version INTEGER NOT NULL REFERENCES decision(version), turn INTEGER NOT NULL UNIQUE REFERENCES turn(seq),
            quote TEXT NOT NULL, hash TEXT NOT NULL
          ) STRICT;
          CREATE TABLE notice (
            version INTEGER PRIMARY KEY REFERENCES decision(version), harness TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0
          ) STRICT;
          CREATE VIRTUAL TABLE decision_fts USING fts5(text, tokenize='unicode61 remove_diacritics 2');
          CREATE TABLE projection (
            singleton INTEGER PRIMARY KEY CHECK(singleton = 1), revision INTEGER NOT NULL, applied INTEGER NOT NULL
          ) STRICT;
          INSERT INTO projection VALUES (1, 0, -1);
        `);
        db.exec(`
          CREATE TABLE repository_finding (
            id INTEGER PRIMARY KEY,
            repository TEXT NOT NULL, revision TEXT NOT NULL, path TEXT NOT NULL, slot TEXT NOT NULL,
            first_line INTEGER NOT NULL, last_line INTEGER NOT NULL, quote TEXT NOT NULL, hash TEXT NOT NULL,
            statement TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('implementation','rationale')),
            state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','dismissed')),
            previous INTEGER REFERENCES repository_finding(id),
            grouped_with INTEGER REFERENCES repository_finding(id),
            decision_version INTEGER REFERENCES decision(version)
          ) STRICT;
          CREATE INDEX repository_finding_source ON repository_finding(repository, path, slot, id);
          CREATE INDEX repository_finding_decision ON repository_finding(decision_version);
          CREATE INDEX repository_finding_group ON repository_finding(grouped_with);
          PRAGMA user_version = 2;
        `);
      });
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function enqueuePrompt(db: DatabaseSync, harness: Harness, event: Hook): void {
  const prompt = event.prompt?.trim();
  if (!prompt || (!extractDecision(prompt) &&
      !(process.env.NOESIS_LAYA === "1" && eligibleForLaya(prompt)))) return;
  const id = event.message_id ?? event.turn_id ?? digest(prompt);
  db.prepare("INSERT OR IGNORE INTO turn(harness, session, external_id, prompt) VALUES (?, ?, ?, ?)")
    .run(harness, event.session_id, id, prompt);
}

export function releaseTurns(db: DatabaseSync, harness: Harness, event: Hook): number {
  // A successful turn also releases staged messages left behind by an interrupted
  // turn in this session. It never releases work from a different session.
  const result = db.prepare("UPDATE turn SET ready=1 WHERE harness=? AND session=? AND ready=0 AND prompt IS NOT NULL")
    .run(harness, event.session_id);
  return Number(result.changes);
}

type Turn = { seq: number; harness: Harness; session: string; prompt: string };
type Current = { version: number; value: string; title: string; accepted_at: string | null };

function addEvidence(db: DatabaseSync, version: number, turn: number, quote: string): void {
  db.prepare("INSERT INTO evidence VALUES (?, ?, ?, ?)").run(version, turn, quote, digest(quote));
}

export async function processTurns(
  db: DatabaseSync,
  suggest?: (prompt: string) => Promise<boolean>,
): Promise<number> {
  const batch = db.prepare("SELECT seq, harness, session, prompt FROM turn WHERE ready=1 AND prompt IS NOT NULL ORDER BY seq LIMIT 25").all() as Turn[];
  const classified: { turn: Turn; candidate: ReturnType<typeof extractDecision>; suggested: boolean }[] = [];
  for (const turn of batch) {
    const candidate = extractDecision(turn.prompt);
    const suggested = !candidate && suggest !== undefined && eligibleForLaya(turn.prompt) && await suggest(turn.prompt);
    classified.push({ turn, candidate, suggested });
  }

  return transaction(db, () => {
    const pending = db.prepare("SELECT 1 FROM turn WHERE seq=? AND ready=1 AND prompt=?");
    const finish = db.prepare("UPDATE turn SET prompt=NULL, topic=? WHERE seq=?");
    for (const { turn, candidate, suggested } of classified) {
      // Another process may have handled this turn while the model ran.
      if (!pending.get(turn.seq, turn.prompt)) continue;
      let topic: string | null = null;
      if (candidate) {
        if (candidate.topic !== null) {
          topic = (candidate.kind === "choice" ? "choice:" : "") + canonical(candidate.topic);
        } else {
          const subjects = db.prepare(`
            SELECT DISTINCT topic FROM (
              SELECT topic FROM turn WHERE harness=? AND session=? AND seq < ? AND topic IS NOT NULL
              ORDER BY seq DESC LIMIT 8
            ) LIMIT 2
          `).all(turn.harness, turn.session, turn.seq);
          if (subjects.length === 1 && !String(subjects[0].topic).startsWith("choice:")) topic = String(subjects[0].topic);
        }
        if (topic) recordDecision(db, turn, topic, candidate);
      } else if (suggested) {
        // A classifier cannot extract a normalized topic or value. Preserve the
        // exact statement and keep it pending, regardless of the returned label.
        recordDecision(db, turn, `statement:${digest(canonical(turn.prompt))}`, {
          kind: "choice", topic: "Decisión sugerida por Laya", value: turn.prompt,
          tentative: true, quote: turn.prompt,
        });
      }
      finish.run(topic, turn.seq);
    }
    return batch.length;
  });
}

function recordDecision(db: DatabaseSync, turn: Turn, topic: string, candidate: NonNullable<ReturnType<typeof extractDecision>>): void {
  const previous = db.prepare("SELECT version, value, title, accepted_at FROM decision WHERE topic=? AND state='current'")
    .get(topic) as Current | undefined;
  if (previous && canonical(previous.value) === canonical(candidate.value)) {
    if (!candidate.tentative) addEvidence(db, previous.version, turn.seq, candidate.quote);
    return;
  }

  const expected = previous?.version ?? null;
  const pending = db.prepare("SELECT version FROM decision WHERE topic=? AND value=? AND state='pending' AND expected IS ?")
    .get(topic, candidate.value, expected);
  if (pending) {
    addEvidence(db, Number(pending.version), turn.seq, candidate.quote);
    return;
  }

  const title = previous?.title ?? candidate.topic ?? topic;
  const time = new Date().toISOString();
  const state = candidate.tentative || previous ? "pending" : "current";
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO decision(topic, title, value, state, expected, recorded_at, accepted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(topic, title, candidate.value, state, expected, time, state === "current" ? time : null);
  const version = Number(lastInsertRowid);
  addEvidence(db, version, turn.seq, candidate.quote);
  db.prepare("INSERT INTO decision_fts(rowid, text) VALUES (?, ?)").run(version, `${title} ${candidate.value}`);
  if (state === "pending") db.prepare("INSERT INTO notice(version, harness) VALUES (?, ?)").run(version, turn.harness);
  else db.exec("UPDATE projection SET revision=revision+1");
}

export function reviewDecision(db: DatabaseSync, version: number, accept: boolean) {
  return transaction(db, () => {
    const proposal = db.prepare("SELECT topic, state, expected FROM decision WHERE version=?").get(version);
    if (proposal?.state !== "pending") throw new Error("Decision is not pending");
    if (accept) {
      const current = db.prepare("SELECT version FROM decision WHERE topic=? AND state='current'").get(proposal.topic);
      if ((current?.version ?? null) !== proposal.expected) throw new Error("Current decision has changed; review the latest version first");
      const time = new Date().toISOString();
      if (current) db.prepare("UPDATE decision SET state='historical', ended_at=? WHERE version=?").run(time, current.version);
      db.prepare("UPDATE decision SET state='current', accepted_at=?, replaces=? WHERE version=?").run(time, proposal.expected, version);
      db.exec("UPDATE projection SET revision=revision+1");
    } else {
      db.prepare("UPDATE decision SET state='dismissed' WHERE version=?").run(version);
    }
    db.prepare("UPDATE notice SET delivered=1 WHERE version=?").run(version);
    return { version, state: accept ? "current" : "dismissed" };
  });
}

export function notices(db: DatabaseSync, harness: Harness) {
  return db.prepare(`
    SELECT d.version, d.title, d.value, c.value AS current
    FROM notice n JOIN decision d USING(version) LEFT JOIN decision c ON c.topic=d.topic AND c.state='current'
    WHERE n.harness=? AND n.delivered=0 AND d.state='pending' ORDER BY d.version LIMIT 3
  `).all(harness);
}

export function pendingDecisions(db: DatabaseSync) {
  return db.prepare(`
    SELECT d.version, d.title, d.value, c.version AS current_version, c.value AS current_value
    FROM decision d LEFT JOIN decision c ON c.topic=d.topic AND c.state='current'
    WHERE d.state='pending' ORDER BY d.version LIMIT 8
  `).all();
}

export function storageStatus(db: DatabaseSync) {
  return {
    staged: db.prepare("SELECT count(*) AS count FROM turn WHERE prompt IS NOT NULL AND ready=0").get()?.count,
    ready: db.prepare("SELECT count(*) AS count FROM turn WHERE prompt IS NOT NULL AND ready=1").get()?.count,
    pending_review: db.prepare("SELECT count(*) AS count FROM decision WHERE state='pending'").get()?.count,
    graph: db.prepare("SELECT revision, applied FROM projection WHERE singleton=1").get(),
  };
}

export function acknowledgeNotice(db: DatabaseSync, harness: Harness, version: number): void {
  db.prepare("UPDATE notice SET delivered=1 WHERE version=? AND harness=?").run(version, harness);
}

export function getDecision(db: DatabaseSync, version: number) {
  const decision = db.prepare(`
    SELECT version, title, value, state, replaces, expected, recorded_at, accepted_at, ended_at FROM decision WHERE version=?
  `).get(version);
  if (!decision) return null;
  const evidence = db.prepare(`
    SELECT quote, hash, harness, session, external_id FROM evidence JOIN turn ON turn.seq=evidence.turn
    WHERE version=? ORDER BY turn.seq LIMIT 5
  `).all(version);
  return { ...decision, evidence };
}

export function searchDecisions(db: DatabaseSync, query: string, history: boolean) {
  const terms = query.match(/[\p{L}\p{N}\p{M}]+/gu)?.slice(0, 12);
  if (!terms?.length) return [];
  return db.prepare(`
    SELECT d.version, d.title, d.value, d.state,
      (SELECT quote FROM evidence WHERE version=d.version ORDER BY turn LIMIT 1) AS quote
    FROM decision_fts JOIN decision d ON d.version=decision_fts.rowid
    WHERE decision_fts MATCH ? AND (d.state='current' OR (?=1 AND d.state='historical'))
    ORDER BY bm25(decision_fts), d.version DESC LIMIT 8
  `).all(terms.map((term) => `"${searchTerm(term)}"`).join(" AND "), Number(history));
}
