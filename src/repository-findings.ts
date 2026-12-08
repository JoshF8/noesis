import type { DatabaseSync } from "node:sqlite";
import type { GitCitation } from "./git-evidence.js";
import { transaction } from "./storage.js";

type Proposal = {
  citation: GitCitation;
  slot: string;
  statement: string;
  role: "implementation" | "rationale";
};

export function proposeFindings(db: DatabaseSync, proposals: Proposal[]) {
  return transaction(db, () => {
    const latest = db.prepare(`
      SELECT id, first_line, last_line, hash, statement FROM repository_finding
      WHERE repository=? AND path=? AND slot=? ORDER BY id DESC LIMIT 1
    `);
    const accepted = db.prepare(`
      SELECT id FROM repository_finding WHERE repository=? AND path=? AND slot=? AND state='accepted'
      ORDER BY id DESC LIMIT 1
    `);
    const insert = db.prepare(`
      INSERT INTO repository_finding(repository, revision, path, slot, first_line, last_line, quote, hash, statement, role, previous)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    return proposals.map(({ citation, slot, statement, role }) => {
      const { repository, revision, path, firstLine, lastLine, quote, hash } = citation;
      const prior = latest.get(repository, path, slot);
      if (prior?.hash === hash && prior.statement === statement &&
          prior.first_line === firstLine && prior.last_line === lastLine) return Number(prior.id);
      const previous = accepted.get(repository, path, slot)?.id ?? null;
      const { lastInsertRowid } = insert.run(repository, revision, path, slot, firstLine, lastLine, quote, hash, statement, role, previous);
      return Number(lastInsertRowid);
    });
  });
}

export function missingFindings(db: DatabaseSync, repository: string, path: string, slots: Set<string>) {
  return db.prepare(`
    SELECT max(id) AS id, slot FROM repository_finding
    WHERE repository=? AND path=? AND state='accepted' AND role='implementation' GROUP BY slot
  `).all(repository, path).filter(({ slot }) => !slots.has(String(slot))).map(({ id }) => getFinding(db, Number(id)));
}

export function getFinding(db: DatabaseSync, id: number) {
  return db.prepare("SELECT * FROM repository_finding WHERE id=?").get(id);
}

export function reviewFinding(db: DatabaseSync, id: number, accept: boolean, version?: number, group?: number) {
  return transaction(db, () => {
    const finding = getFinding(db, id);
    if (finding?.state !== "pending") throw new Error("El hallazgo no está pendiente.");
    if (!accept) {
      db.prepare("UPDATE repository_finding SET state='dismissed' WHERE id=?").run(id);
      return;
    }
    const latest = db.prepare(`
      SELECT id FROM repository_finding WHERE repository=? AND path=? AND slot=? ORDER BY id DESC LIMIT 1
    `).get(finding.repository, finding.path, finding.slot);
    if (latest?.id !== id) throw new Error("Hay una propuesta más reciente para ese fragmento.");
    if (group !== undefined) {
      const anchor = getFinding(db, group);
      if (anchor?.state !== "accepted" || anchor.grouped_with !== null ||
          anchor.statement !== finding.statement || anchor.role !== finding.role || anchor.decision_version !== (version ?? null)) {
        throw new Error("El hallazgo elegido debe compartir afirmación, función y versión de decisión.");
      }
    }
    if (version !== undefined && !db.prepare("SELECT 1 FROM decision WHERE version=? AND state IN ('current','historical')").get(version)) {
      throw new Error("Elegí una versión confirmada de la decisión.");
    }
    db.prepare("UPDATE repository_finding SET state='accepted', decision_version=?, grouped_with=? WHERE id=?")
      .run(version ?? null, group ?? null, id);
  });
}

export function listFindings(db: DatabaseSync, query: string, version?: number, limit = 25, citationLimit = 8) {
  const rows = db.prepare(`
    SELECT * FROM repository_finding
    WHERE state='accepted' AND grouped_with IS NULL AND (? IS NULL OR decision_version = ?)
      AND instr(lower(statement || ' ' || path), lower(?)) > 0
    ORDER BY id DESC LIMIT ?
  `).all(version ?? null, version ?? null, query, limit);
  const citations = db.prepare(`
    SELECT id, repository, revision, path, first_line, last_line, quote, hash, previous
    FROM repository_finding WHERE state='accepted' AND (id=? OR grouped_with=?) ORDER BY id LIMIT ?
  `);
  return rows.map(({ id, statement, role, decision_version }) => {
    const evidence = citations.all(id, id, citationLimit + 1);
    return {
      id, statement, role, decision_version,
      citations: evidence.slice(0, citationLimit), more_citations: evidence.length > citationLimit,
    };
  });
}
