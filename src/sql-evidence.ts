import { openGitSource } from "./git-evidence.js";

const identifier = '([a-z_][a-z_0-9$]*|"(?:[^"]|"")+")';
const tableHeader = new RegExp(
  `^(create|alter|drop)\\s+table\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?${identifier}(?:\\s*\\.\\s*${identifier})?(?=\\s|[;(]|$)`,
  "iu",
);
const token = /--[^\r\n]*|\/\*|\s+|[eE]'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|(\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$)[\s\S]*?\1|[a-zA-Z_][a-zA-Z_0-9$]*|[^\s]/yu;

function commentEnd(text: string, start: number): number {
  const markers = /\/\*|\*\//gu;
  markers.lastIndex = start;
  let depth = 1;
  for (let match = markers.exec(text); match; match = markers.exec(text)) {
    depth += match[0] === "/*" ? 1 : -1;
    if (depth === 0) return markers.lastIndex;
  }
  throw new Error("Comentario SQL sin cerrar.");
}

export function sqlFindings(directory: string, path: string) {
  if (!path.endsWith(".sql")) throw new Error("Indicá un archivo .sql explícito.");
  const source = openGitSource(directory, path);
  const text = source.text.replace(/^\uFEFF/u, " ");
  if (text.includes("\0")) throw new Error("El archivo SQL contiene bytes nulos.");
  const lexer = new RegExp(token);
  const findings: { slot: string; statement: string; citation: ReturnType<typeof source.cite> }[] = [];
  let start = -1;
  let firstLine = 1;
  let line = 1;
  let begin = 0;
  const leadingTokens: string[] = [];
  const occurrences = new Map<string, number>();
  while (lexer.lastIndex < text.length) {
    const match = lexer.exec(text)!;
    const part = match[0];
    if (part === "/*") lexer.lastIndex = commentEnd(text, lexer.lastIndex);
    const consumed = text.slice(match.index, lexer.lastIndex);
    if (part === "'" || part === '"' || part === "\\" || part === "$") {
      throw new Error("El SQL contiene sintaxis no admitida o texto sin cerrar.");
    }
    if (!/^(?:\s|--|\/\*)/u.test(part)) {
      if (start < 0) {
        start = match.index;
        firstLine = line;
        begin = text.lastIndexOf("\n", start - 1) + 1;
      }
      if (leadingTokens.length < 4) leadingTokens.push(part.toLowerCase());
    }
    if (part === ";" && start >= 0) {
      const statement = text.slice(start, lexer.lastIndex);
      const leading = leadingTokens.join(" ");
      if (/^(?:copy|set|reset)(?: |$)/u.test(leading) ||
          /^create(?: or replace)? (?:function|procedure|rule)(?: |$)/u.test(leading)) {
        throw new Error("El archivo mezcla DDL de tablas con SQL no admitido por el detector.");
      }
      const header = tableHeader.exec(statement);
      const nextLine = text.indexOf("\n", lexer.lastIndex);
      const standalone = !text.slice(begin, start).trim() &&
        !text.slice(lexer.lastIndex, nextLine < 0 ? text.length : nextLine).trim();
      if (header && standalone && Buffer.byteLength(statement) <= 4000) {
        const [, operation, name, qualified] = header;
        const table = [name, qualified].filter(Boolean).map((part) => part.startsWith('"') ? part : part.toLowerCase()).join(".");
        const occurrence = (occurrences.get(table) ?? 0) + 1;
        occurrences.set(table, occurrence);
        if (findings.length === 100) throw new Error("La migración supera el límite de 100 hallazgos por archivo.");
        findings.push({
          slot: `sql:${table}:${occurrence}`,
          statement: `La revisión declara ${operation.toUpperCase()} TABLE para ${table}.`,
          citation: source.cite(firstLine, line),
        });
      }
      start = -1;
      leadingTokens.length = 0;
    }
    line += consumed.split("\n").length - 1;
  }
  if (start >= 0) throw new Error("El SQL contiene una sentencia sin punto y coma final.");
  return { repository: source.repository, revision: source.revision, path, findings };
}
