import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { Plugin } from "@opencode/plugin";
import { previousAssistant } from "./context.mjs";

export default Plugin.define({
  id: "noesis.capture",
  async setup(ctx) {
    if (ctx.options.directory && ctx.options.directory !== ctx.location.directory) return;
    const { node, cli } = ctx.options;
    if (typeof node !== "string" || typeof cli !== "string" || !isAbsolute(node) || !isAbsolute(cli)) {
      throw new Error("Noesis needs absolute `node` and `cli` paths");
    }
    if (process.env.NOESIS_INTERNAL === "1") return;

    function run(args, event) {
      return new Promise((resolve, reject) => {
        const child = spawn(node, [cli, ...args], {
          stdio: [event ? "pipe" : "ignore", "pipe", "pipe"],
          windowsHide: true,
          timeout: args[0] === "process" ? 15000 : 2500,
        });
        let output = "";
        child.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
        child.stderr.resume();
        child.on("error", reject);
        child.on("close", (code) => {
          if (code === 0) resolve(output);
          else reject(new Error(`Noesis ${args[0]} failed (${code ?? "timeout"})`));
        });
        if (event) {
          child.stdin.on("error", reject);
          child.stdin.end(JSON.stringify(event));
        }
      });
    }

    const report = (error) => console.error(`[noesis] ${error.message}`);
    const controller = new AbortController();
    let work = Promise.resolve();
    function schedule(task) {
      work = work.then(task).catch(report);
    }
    async function publishNotices(sessionID) {
      const pending = JSON.parse(await run(["notices", "opencode"]));
      for (const notice of pending) {
        await ctx.session.synthetic({
          sessionID,
          resume: false,
          text: `Noesis: ¿querés guardar la decisión #${notice.version}? Pide el detalle por MCP o usa /noesis-review ${notice.version} accept|dismiss.`,
        });
        await run(["ack", "opencode", String(notice.version)]);
      }
    }

    const prompts = await ctx.session.hook("prompt", async (event) => {
      if (event.prompt.text.length <= 280) {
        const previous = await previousAssistant(ctx.session, event).catch(() => undefined);
        await run(["hook", "opencode"], {
          hook_event_name: "UserPromptSubmit",
          session_id: event.sessionID,
          message_id: event.messageID,
          prompt: event.prompt.text,
          previous_assistant: previous,
        }).catch(report);
      }
      schedule(() => publishNotices(event.sessionID));
    });
    const commands = await ctx.command.transform((editor) => {
      editor.add({
        name: "noesis-review",
        description: "Review a Noesis decision: <id> accept|dismiss",
        async execute({ sessionID, prompt }) {
          const match = /^([1-9]\d*)\s+(accept|dismiss)$/u.exec(prompt.text.trim());
          if (!match) {
            await ctx.session.synthetic({ sessionID, resume: false, text: "Uso: /noesis-review <id> accept|dismiss" });
            return;
          }
          try {
            await run(["review", match[1], match[2]]);
            await ctx.session.synthetic({ sessionID, resume: false, text: `Noesis: revisión registrada para #${match[1]}.` });
            schedule(() => run(["process"]));
          } catch {
            await ctx.session.synthetic({ sessionID, resume: false, text: "Noesis: la revisión no se aplicó. Consulta la versión vigente e inténtalo de nuevo." });
          }
        },
      });
    });
    const stream = await ctx.event.subscribe({ types: ["session.execution.succeeded"], signal: controller.signal });
    void (async () => {
      for await (const event of stream) {
        const sessionID = event.data.sessionID;
        schedule(async () => {
          const location = event.location ?? (await ctx.session.get({ sessionID })).location;
          if (location?.directory !== ctx.location.directory) return;
          await run(["hook", "opencode"], { hook_event_name: "Stop", session_id: sessionID });
          await run(["process"]).catch(report);
          await publishNotices(sessionID);
        });
      }
    })().catch((error) => { if (!controller.signal.aborted) report(error); });

    schedule(() => run(["process"]));
    return () => {
      controller.abort();
      void prompts.dispose();
      void commands.dispose();
    };
  },
});
