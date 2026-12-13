import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { readGitCitation } from "../dist/git-evidence.js";
import { reviewFinding } from "../dist/repository-findings.js";
import { openStore } from "../dist/storage.js";

test("a Git citation reads only the requested lines from the committed file", async (t) => {
  const repository = await mkdtemp(join(tmpdir(), "noesis-git-evidence-"));
  t.after(() => rm(repository, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", repository, ...args], { encoding: "utf8", stdio: "pipe" });
  git("init");
  await mkdir(join(repository, "migrations"));
  const path = "migrations/001.sql";
  await writeFile(join(repository, path), "-- fixture\nCREATE TABLE invoices (\n  id INTEGER\n);\n");
  git("add", "--", path);
  git("-c", "user.name=Noesis test", "-c", "user.email=noesis@example.invalid", "commit", "-m", "Synthetic migration");
  await writeFile(join(repository, path), "DROP TABLE invoices;\n");
  await writeFile(join(repository, "untracked.sql"), "SELECT 1;\n");

  const citation = readGitCitation(repository, path, 2, 4);
  assert.equal(citation.revision, git("rev-parse", "HEAD").trim());
  assert.equal(citation.path, path);
  assert.equal(citation.quote, "CREATE TABLE invoices (\n  id INTEGER\n);");
  assert.deepEqual(readGitCitation(repository, path, 2, 4), citation);
  assert.throws(() => readGitCitation(repository, "migrations/../untracked.sql", 1, 1), /ruta exacta/u);
  assert.throws(() => readGitCitation(repository, "untracked.sql", 1, 1), /archivo regular/u);
  assert.throws(() => readGitCitation(repository, "migrations", 1, 1), /archivo regular/u);
  assert.throws(() => readGitCitation(repository, path, 5, 5), /fuera del archivo/u);

  git("add", "--", path);
  git("-c", "user.name=Noesis test", "-c", "user.email=noesis@example.invalid", "commit", "-m", "Change synthetic migration");
  const changed = readGitCitation(repository, path, 1, 1);
  assert.equal(changed.quote, "DROP TABLE invoices;");
  assert.notEqual(changed.revision, citation.revision);
  assert.notEqual(changed.hash, citation.hash);
});

test("repository review links SQL and rationale to a decision version and keeps changed evidence pending", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "noesis-repository-review-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repository = join(directory, "repo");
  const dataDir = join(directory, "data");
  await mkdir(repository);
  const git = (...args) => execFileSync("git", ["-C", repository, ...args], { encoding: "utf8", stdio: "pipe" });
  const commit = () => {
    git("add", ".");
    git("-c", "user.name=Noesis test", "-c", "user.email=noesis@example.invalid", "commit", "-m", "Synthetic evidence");
  };
  git("init");
  const sql = `/* outer /* inner */ CREATE TABLE fake (id int); */
SELECT $code$; CREATE TABLE also_fake (id int);$code$;
CREATE TABLE billing.invoices (
  id INTEGER
);
`;
  await writeFile(join(repository, "001.sql"), sql);
  await writeFile(join(repository, "mirror.sql"), sql);
  await writeFile(join(repository, "ADR.md"), "Las facturas se conservan para permitir conciliación.\n");
  commit();
  const env = { ...process.env, NOESIS_DATA_DIR: dataDir, NOESIS_LAYA: "0" };
  const cli = (args, input) => execFileSync(process.execPath, ["dist/cli.js", ...args], { env, encoding: "utf8", input });
  const architecture = (...args) => JSON.parse(cli(["architecture", ...args]));
  const capture = (turn, prompt) => {
    for (const hook of ["UserPromptSubmit", "Stop"]) {
      cli(["hook", "opencode"], JSON.stringify({ hook_event_name: hook, session_id: "git-test", turn_id: turn, prompt }));
    }
    cli(["process"]);
  };
  capture("first", "Acordamos usar PostgreSQL para la facturación");
  const scan = () => architecture("scan", repository, "001.sql");
  const first = scan().findings;
  assert.equal(first.length, 1);
  assert.equal(first[0].first_line, 3);
  assert.deepEqual(scan().findings, first);
  assert.deepEqual(architecture("decision", "1").findings, []);
  assert.throws(() => architecture("review", String(first[0].id)), /terminal interactiva/u);
  const rationale = architecture("rationale", repository, "ADR.md", "1", "1", "Motivo: permitir conciliación.");
  const mirror = architecture("scan", repository, "mirror.sql").findings[0];
  const prior = process.env.NOESIS_DATA_DIR;
  process.env.NOESIS_DATA_DIR = dataDir;
  const db = openStore();
  if (prior === undefined) delete process.env.NOESIS_DATA_DIR;
  else process.env.NOESIS_DATA_DIR = prior;
  try {
    reviewFinding(db, first[0].id, true, 1);
    reviewFinding(db, mirror.id, true, 1, first[0].id);
    reviewFinding(db, rationale.id, true, 1);
  } finally {
    db.close();
  }
  assert.deepEqual(architecture("decision", "1").findings.map(({ role, citations }) => [role, citations.length]), [
    ["rationale", 1], ["implementation", 2],
  ]);
  capture("second", "Decidimos usar SQLite para la facturación");
  cli(["review", "2", "accept"]);
  assert.equal(architecture("decision", "1").decision.state, "historical");
  assert.deepEqual(architecture("decision", "2").findings, []);

  for (const optedIn of [false, true]) {
    const args = ["dist/cli.js", "mcp"];
    if (optedIn) args.push("--repository-evidence");
    const transport = new StdioClientTransport({ command: process.execPath, args, env });
    const client = new Client({ name: "synthetic-git-client", version: "1.0.0" });
    try {
      await client.connect(transport);
      const { structuredContent } = await client.callTool({ name: "context_get", arguments: { version: 1 } });
      assert.equal(Object.hasOwn(structuredContent, "repository_findings"), optedIn);
      const { tools } = await client.listTools();
      assert.equal(tools.some(({ name }) => name === "context_repository_search"), optedIn);
      if (optedIn) {
        assert.equal(structuredContent.repository_findings[1].citations.length, 2);
        const { structuredContent: search } = await client.callTool({
          name: "context_repository_search", arguments: { query: "invoices" },
        });
        assert.equal(search.results[0].decision_version, 1);
      }
    } finally {
      await client.close();
      await transport.close();
    }
  }

  await writeFile(join(repository, "001.sql"), sql.replace("CREATE TABLE billing.invoices (\n  id INTEGER\n)", "DROP TABLE billing.invoices"));
  commit();
  const changed = scan().findings[0];
  assert.equal(changed.state, "pending");
  assert.equal(changed.previous, first[0].id);
  assert.match(changed.statement, /DROP TABLE/u);
  assert.equal(architecture("decision", "1").findings[1].citations[0].revision, first[0].revision);
  await writeFile(join(repository, "001.sql"), "-- empty migration fixture\n");
  commit();
  assert.deepEqual(scan().not_detected_in_revision.map(({ id }) => id), [first[0].id]);
});
