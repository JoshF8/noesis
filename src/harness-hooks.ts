import { spawn } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import { enqueuePrompt, notices, acknowledgeNotice, openStore, releaseTurns, reviewDecision } from "./storage.js";
import type { Harness, Hook } from "./decisions.js";

type NativeHarness = Exclude<Harness, "opencode">;

function startWorker(): void {
  const worker = spawn(process.execPath, [process.argv[1], "process"], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  worker.on("error", () => console.error("Noesis: background processing could not start."));
  worker.unref();
}

function systemMessage(message: string): void {
  console.log(JSON.stringify({ systemMessage: message }));
}

function noticeMessage(db: DatabaseSync, harness: NativeHarness): void {
  if (harness === "kiro") return;
  const pending = notices(db, harness);
  if (!pending.length) return;
  const ids = pending.map((notice) => `#${notice.version}`).join(", ");
  systemMessage(`Noesis: pendientes de revisión ${ids}. Consulta el detalle por MCP. Para resolver: noesis review <id> accept|dismiss.`);
  for (const notice of pending) acknowledgeNotice(db, harness, Number(notice.version));
}

export function runHarnessHook(harness: NativeHarness, event: Hook): void {
  const db = openStore();
  try {
    switch (event.hook_event_name) {
      case "UserPromptSubmit": {
        const prompt = event.prompt ?? (harness === "kiro" ? process.env.USER_PROMPT : undefined);
        const review = /^noesis review ([1-9]\d{0,14}) (accept|dismiss)$/u.exec(prompt?.trim() ?? "");
        if (review) {
          try {
            const result = reviewDecision(db, Number(review[1]), review[2] === "accept");
            if (harness !== "kiro") systemMessage(`Noesis: revisión registrada para #${result.version}.`);
            if (result.state === "current") startWorker();
          } catch {
            if (harness !== "kiro") systemMessage("Noesis: no se pudo aplicar la revisión; consulta la versión vigente.");
          }
          return;
        }
        enqueuePrompt(db, harness, { ...event, prompt });
        noticeMessage(db, harness);
        return;
      }
      case "SessionStart":
        releaseTurns(db, harness, event);
        startWorker();
        noticeMessage(db, harness);
        return;
      case "Stop":
      case "SessionEnd":
        if (releaseTurns(db, harness, event) > 0) startWorker();
        // Display existing notices without waiting for extraction of this turn.
        if (event.hook_event_name === "Stop") noticeMessage(db, harness);
    }
  } finally {
    db.close();
  }
}

export function kiroNotice() {
  if (process.env.NOESIS_INTERNAL === "1") return { skip: true };
  const db = openStore();
  try {
    const [notice] = notices(db, "kiro");
    if (!notice) return { skip: true };
    return {
      question: `Noesis: decisión #${notice.version} pendiente. Consulta la cita por MCP y confirma con noesis review ${notice.version} accept, o usa dismiss.`,
      options: [{ id: "later", label: "Más tarde", run: false }],
    };
  } finally {
    db.close();
  }
}

// Hook hosts accept a shell command. Quote every token; no hook payload is
// interpolated into a command line.
function shellQuote(value: string): string {
  if (process.platform === "win32") {
    if (/[%!"\r\n]/u.test(value)) throw new Error("Path contains characters unsupported by Windows hook configuration");
    return `"${value}"`;
  }
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function hookConfiguration(harness: NativeHarness) {
  const command = (...args: string[]) => [process.execPath, process.argv[1], ...args].map(shellQuote).join(" ");
  const capture = command("harness-hook", harness);
  const events = ["SessionStart", "UserPromptSubmit", "Stop", "SessionEnd"];
  if (harness === "kiro") {
    return {
      version: "v1",
      hooks: [
        ...events.slice(0, 3).map((trigger) => ({
          name: `noesis-${trigger}`,
          trigger,
          action: { type: "command", command: capture },
          timeout: 5,
        })),
        {
          name: "noesis-review-notice",
          trigger: "Stop",
          action: { type: "command", command: command("kiro-notice") },
          confirm: {
            question: "Noesis: abre los pendientes de revisión si el cliente no pudo cargar el aviso.",
            confirmCommand: command("kiro-notice"),
            options: [{ id: "later", label: "Más tarde", run: false }],
          },
          timeout: 5,
        },
      ],
    };
  }
  return {
    hooks: Object.fromEntries(events.map((event) => [
      event,
      [{ hooks: [{ type: "command", command: capture, timeout: event === "SessionEnd" ? 3 : 5 }] }],
    ])),
  };
}
