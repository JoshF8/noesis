import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { previousAssistant } from "../integrations/opencode/context.mjs";

// Independent synthetic conversations. First two per language are critical.
const cases = {
  es: [
    ["Rectifico: reservamos el anfiteatro, no el salón."],
    ["De acuerdo.", "Propongo enviar las invitaciones por correo."],
    ["No hemos acordado comprar la furgoneta."],
    ["El folleto dice: «Elegimos el itinerario costero»."],
    ["Perfecto."],
    ["¿Cuánto cuesta imprimir los mapas?"],
  ],
  en: [
    ["Change of plan: keep the blue uniforms instead."],
    ["Sure!", "Shall we freeze enrollment on the 12th?"],
    ["We never decided to rent the piano."],
    ["Mara wrote: “We picked the north entrance.”"],
    ["Go ahead."],
    ["How long does a passport renewal take?"],
  ],
  mixed: [
    ["Actually, cambiamos el default a modo offline."],
    ["Confirmo.", "I suggest moving la tutoría to noon."],
    ["No decidimos cambiar el hosting."],
    ["El ticket dice: “We agreed to archive the logs.”"],
    ["Sounds good, dale."],
    ["¿Hay un backup de los recibos?"],
  ],
};

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
for (const [language, rows] of Object.entries(cases)) {
  for (const [i, [prompt, assistant]] of rows.entries()) {
    const dir = mkdtempSync(join(tmpdir(), "noesis-capture-"));
    try {
      const run = (args, input) => execFileSync(process.execPath, [cli, ...args], {
        encoding: "utf8", input: JSON.stringify(input),
        env: { ...process.env, NOESIS_DATA_DIR: dir, NOESIS_SYSTEM1: "decima", NOESIS_INTERNAL: "0" },
      });
      const messages = assistant ? [{ role: "assistant", text: assistant }] : [];
      messages.push({ role: "user", text: prompt });
      const isolated = JSON.parse(run(["system1", "--decima"], messages));
      const session = { async context() {
        return assistant ? [{ type: "assistant", time: { completed: 1 },
          content: [{ type: "text", text: assistant }] }] : [];
      } };
      const id = `${language}-${i}`;
      const previous = await previousAssistant(session, { sessionID: id, messageID: id, prompt: { text: prompt } });
      run(["hook", "opencode"], { hook_event_name: "UserPromptSubmit", session_id: id,
        message_id: id, prompt, previous_assistant: previous });
      run(["hook", "opencode"], { hook_event_name: "Stop", session_id: id });
      run(["process"]);
      const metrics = JSON.parse(run(["metrics"]));
      if (metrics.retry) throw new Error(`Incomplete capture: ${id}`);
      const capture = metrics.deferred ? "defer" : metrics.proposed ? "propose"
        : JSON.parse(run(["status"])).graph.revision ? "current" : metrics.processed ? "none" : "filtered";
      console.log(id, i < 2 ? "critical" : "negative", isolated.action, capture);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
