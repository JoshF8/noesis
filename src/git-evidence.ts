import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { digest } from "./decisions.js";

const maxBlobBytes = 128 * 1024;
const maxQuoteBytes = 4096;
const oid = "[a-f0-9]{40}(?:[a-f0-9]{24})?";
const objectId = new RegExp(`^${oid}$`, "u");
const regularEntry = new RegExp(`^100(?:644|755) blob (${oid})\\t`, "u");

function git(repository: string, ...args: string[]): Buffer {
  // A parent process's Git worktree or object overrides must not redirect reads.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^git_/iu.test(key)));
  env.GIT_NO_REPLACE_OBJECTS = "1";
  env.GIT_NO_LAZY_FETCH = "1";
  env.GIT_ALLOW_PROTOCOL = "";
  try {
    return execFileSync("git", ["--literal-pathspecs", "-C", repository, ...args], {
      env, maxBuffer: maxBlobBytes, timeout: 5000, stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw new Error(`No se pudo leer la fuente Git (${args[0]}).`);
  }
}

export function openGitSource(directory: string, path: string) {
  if (/[:\\\p{Cc}\p{Cf}]/u.test(path) ||
      path.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("Indicá una ruta exacta relativa a la raíz del repositorio.");
  }
  const repository = realpathSync(directory);
  if (!/^\r?\n$/u.test(git(repository, "rev-parse", "--show-prefix").toString())) {
    throw new Error("Indicá la raíz del repositorio Git.");
  }
  const revision = git(repository, "rev-parse", "--verify", "HEAD^{commit}").toString().trim();
  if (!objectId.test(revision)) throw new Error("Git no devolvió una revisión válida.");

  const entry = git(repository, "ls-tree", "-z", revision, "--", path).toString();
  const match = regularEntry.exec(entry);
  if (!match || entry.slice(match[0].length) !== `${path}\0`) {
    throw new Error("La ruta no corresponde a un archivo regular en la revisión de Git.");
  }
  const blob = match[1];
  if (Number(git(repository, "cat-file", "-s", blob).toString()) > maxBlobBytes) {
    throw new Error("El archivo supera el límite de lectura de 128 KiB.");
  }
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(git(repository, "cat-file", "blob", blob));
  const lines = text.split(/\r?\n/u);
  if (lines.at(-1) === "") lines.pop();
  function cite(firstLine: number, lastLine: number) {
    if (!Number.isSafeInteger(firstLine) || firstLine < 1 ||
        !Number.isSafeInteger(lastLine) || lastLine < firstLine) {
      throw new Error("Indicá un rango de líneas válido.");
    }
    if (lastLine > lines.length) throw new Error("El rango de líneas queda fuera del archivo.");
    const quote = lines.slice(firstLine - 1, lastLine).join("\n");
    if (!quote.trim() || Buffer.byteLength(quote) > maxQuoteBytes || /[\p{Cc}\p{Cf}]/u.test(quote.replace(/[\t\n]/gu, ""))) {
      throw new Error("La cita debe ser texto legible y tener como máximo 4 KiB.");
    }
    return { repository, revision, path, firstLine, lastLine, quote, hash: digest(quote) };
  }
  return { repository, revision, path, text, cite };
}

export function readGitCitation(directory: string, path: string, firstLine: number, lastLine: number) {
  return openGitSource(directory, path).cite(firstLine, lastLine);
}

export type GitCitation = ReturnType<typeof readGitCitation>;
