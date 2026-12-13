import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { readGitCitation } from "./git-evidence.js";
import { getFinding, listFindings, missingFindings, proposeFindings, reviewFinding } from "./repository-findings.js";
import { sqlFindings } from "./sql-evidence.js";
import { getDecision, openStore } from "./storage.js";

const usage = `Usage: noesis architecture <command>
  scan <repo-root> <migration.sql>
  rationale <repo-root> <file> <first-line> <last-line> <statement>
  pending
  show <finding-id>
  review <finding-id> [decision-version|-] [group-finding-id]
  search <query>
  decision <decision-version>`;

function positiveId(value: string): number {
  const id = Number(value);
  if (!/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(id)) throw new Error("Indicá un entero positivo.");
  return id;
}

export async function runRepositoryCli([command, ...args]: string[]): Promise<number> {
  const arity = new Map([
    ["scan", [2]], ["rationale", [5]], ["pending", [0]], ["show", [1]],
    ["review", [1, 2, 3]], ["search", [1]], ["decision", [1]],
  ]);
  if (!arity.get(command)?.includes(args.length)) {
    console.error(usage);
    return 2;
  }
  if (command === "review" && (!stdin.isTTY || !stdout.isTTY)) {
    console.error("Confirmá el hallazgo desde una terminal interactiva.");
    return 2;
  }
  const db = openStore();
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  try {
    if (command === "scan") {
      const scan = sqlFindings(args[0], args[1]);
      const ids = proposeFindings(db, scan.findings.map((candidate) => ({ ...candidate, role: "implementation" })));
      const slots = new Set(scan.findings.map(({ slot }) => slot));
      print({
        revision: scan.revision,
        findings: ids.map((id) => getFinding(db, id)),
        not_detected_in_revision: missingFindings(db, scan.repository, scan.path, slots),
      });
    } else if (command === "rationale") {
      const [directory, path, first, last, text] = args;
      const statement = text.trim();
      if (!statement || statement.length > 512 || /[\p{Cc}\p{Cf}]/u.test(statement)) {
        throw new Error("Indicá una afirmación legible de hasta 512 caracteres.");
      }
      const citation = readGitCitation(directory, path, positiveId(first), positiveId(last));
      const [id] = proposeFindings(db, [{ citation, statement, slot: `rationale:${first}:${last}`, role: "rationale" }]);
      print(getFinding(db, id));
    } else if (command === "pending") {
      print(db.prepare(`
        SELECT id, statement, role, revision, path, previous FROM repository_finding AS proposal
        WHERE state='pending' AND NOT EXISTS (
          SELECT 1 FROM repository_finding AS newer WHERE newer.repository=proposal.repository
            AND newer.path=proposal.path AND newer.slot=proposal.slot AND newer.id>proposal.id
        ) ORDER BY id DESC LIMIT 25
      `).all());
    } else if (command === "show") {
      print(getFinding(db, positiveId(args[0])) ?? null);
    } else if (command === "search") {
      print(listFindings(db, args[0].trim()));
    } else if (command === "decision") {
      const version = positiveId(args[0]);
      print({ decision: getDecision(db, version), findings: listFindings(db, "", version) });
    } else if (command === "review") {
      const id = positiveId(args[0]);
      const version = args[1] && args[1] !== "-" ? positiveId(args[1]) : undefined;
      const group = args[2] ? positiveId(args[2]) : undefined;
      const finding = getFinding(db, id);
      if (finding?.state !== "pending") throw new Error("El hallazgo no está pendiente.");
      print({
        proposed: finding,
        previous: finding.previous === null ? null : getFinding(db, Number(finding.previous)),
        decision: version === undefined ? null : getDecision(db, version),
        group: group === undefined ? null : getFinding(db, group),
      });
      const terminal = createInterface({ input: stdin, output: stdout });
      try {
        const answer = (await terminal.question("¿Confirmar el hallazgo y sus vínculos? [guardar/descartar/pendiente] ")).trim();
        if (answer === "guardar" || answer === "descartar") {
          reviewFinding(db, id, answer === "guardar", version, group);
          print(getFinding(db, id));
        }
      } finally {
        terminal.close();
      }
    }
    return 0;
  } finally {
    db.close();
  }
}
