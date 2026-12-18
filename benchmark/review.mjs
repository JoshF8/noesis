import { randomInt } from "node:crypto";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";
import { dataDirectory } from "../dist/storage.js";

const args = process.argv.slice(2);
const [first, last] = args.map(Number);
if (!stdin.isTTY || !stdout.isTTY || args.length !== 2 ||
    !args.every(x => /^[1-9]\d*$/.test(x) && Number.isSafeInteger(Number(x))) || last < first) {
  console.error("Uso en terminal local: node benchmark/review.mjs <primera-versión> <última-versión>");
  process.exit(2);
}

const db = new DatabaseSync(join(dataDirectory(), "context.sqlite"), { readOnly: true });
let rows;
try {
  rows = db.prepare(`
    SELECT value, title='System 1 · revisar contexto' AS deferred
    FROM decision JOIN notice USING(version)
    WHERE state='pending' AND version BETWEEN ? AND ?
      AND title IN ('System 1 · revisar contexto', 'Decisión sugerida por System 1')
  `).all(first, last);
} finally {
  db.close();
}
if (!rows.length) {
  console.log("No hay revisiones de System 1 pendientes en ese intervalo.");
  process.exit(0);
}

// Hide the route and order so they cannot guide the human label.
for (let i = rows.length - 1; i > 0; i--) {
  const j = randomInt(i + 1);
  [rows[i], rows[j]] = [rows[j], rows[i]];
}
const groups = ["Propuestas", "Diferidas"].map(grupo => ({
  grupo, explícitas: 0, tentativas: 0, negativas: 0, dudosas: 0,
}));
const labels = { e: "explícitas", t: "tentativas", n: "negativas", d: "dudosas" };
const terminal = createInterface({ input: stdin, output: stdout });
const stop = new AbortController();
terminal.on("SIGINT", () => stop.abort());
stdout.write("\x1b[?1049h");
try {
  for (const [i, row] of rows.entries()) {
    stdout.write("\x1b[2J\x1b[H");
    console.log(`Revisión privada ${i + 1}/${rows.length} · Solo lectura\n`);
    console.log(row.value.replace(/[^\S\n]+/gu, " ").replace(/[\p{Cc}\p{Cf}]/gu, c => c === "\n" ? c : " "));
    console.log("\n¿Hay una elección o acuerdo concreto de la persona?");
    console.log("e: explícito · t: preferencia tentativa · n: ninguno · d: falta contexto");
    let key;
    do {
      key = (await terminal.question("> ", { signal: stop.signal })).trim().toLowerCase();
    } while (!Object.hasOwn(labels, key));
    groups[row.deferred][labels[key]]++;
  }
} catch (error) {
  if (!stop.signal.aborted) throw error;
} finally {
  terminal.close();
  stdout.write("\x1b[?1049l");
}
if (stop.signal.aborted) {
  console.log("Revisión cancelada. No se guardaron etiquetas.");
} else {
  console.table(groups.map(group => {
    const hits = group.explícitas + group.tentativas;
    const known = hits + group.negativas;
    return { ...group, positivas: known ? `${hits}/${known}` : "sin evaluar" };
  }));
  console.log("Positivas excluye dudas. Solo mide esta muestra pendiente. No se guardaron etiquetas.");
}
