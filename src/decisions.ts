import { createHash } from "node:crypto";
import { z } from "zod/v4";

export const harnessSchema = z.enum(["opencode", "claude", "codex", "kiro"]);
export type Harness = z.infer<typeof harnessSchema>;

const identifier = z.string().min(1).max(256);
export const hookSchema = z.object({
  hook_event_name: z.enum(["SessionStart", "UserPromptSubmit", "Stop", "SessionEnd"]),
  session_id: identifier,
  turn_id: identifier.optional(),
  message_id: identifier.optional(),
  prompt: z.string().optional(),
  previous_assistant: z.string().trim().min(1).max(1000).optional(),
});
export type Hook = z.infer<typeof hookSchema>;

export function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function canonical(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();
}

type Candidate = {
  kind: "schedule" | "choice";
  topic: string | null;
  value: string;
  tentative: boolean;
  quote: string;
};

const weekdays = new Map([
  ["monday", "lunes"], ["tuesday", "martes"], ["wednesday", "miércoles"],
  ["thursday", "jueves"], ["friday", "viernes"], ["saturday", "sábado"], ["sunday", "domingo"],
]);

export function searchTerm(term: string): string {
  return weekdays.get(canonical(term)) ?? term;
}

function validSubject(text: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{N} -]{0,79}$/u.test(text) &&
    !/(?:^|[ -])(?:no|not|si|sí|if|maybe|perhaps|might|quizá|quizás|posiblemente|tal vez|podría|podríamos|ejemplo|example|hipótesis|próximo|próxima|siguiente|next)(?=$|[ -])/iu.test(text);
}

// Deliberately conservative: recognize complete, self-contained phrases, not arbitrary prose.
export function extractDecision(prompt: string): Candidate | undefined {
  const quote = prompt.trim();
  if (quote.length > 280 || /[\r\n?¿`"“”«»]/u.test(quote)) return;
  const sentence = quote.replace(/[.!]$/u, "");
  const choice = /^(?:(acordamos usar|decidimos usar|quizás? usemos) (.+?) para (.+)|(we agreed to use|we decided to use|maybe we should use) (.+?) for (.+))$/iu.exec(sentence);
  if (choice) {
    const mode = canonical(choice[1] ?? choice[4]);
    const value = choice[2] ?? choice[5];
    const topic = (choice[3] ?? choice[6]).replace(/^(?:la|el|the) /iu, "");
    if (!validSubject(topic) || !/^[\p{L}\p{N}][\p{L}\p{N} .+/#-]{0,63}$/u.test(value) ||
        /(?:^| )(?:(?:or|o|and|y|pero|but|if|si|instead|en vez de)(?= )|not |no )/iu.test(value)) return;
    return { kind: "choice", topic, value, tentative: /^(?:quizá|maybe)/u.test(mode), quote };
  }
  const agreed = /^(?:acordamos|decidimos) (?:que |(?:hacer|mover|pasar|realizar) )?(.+?) (?:será |queda )?(?:para |el )?((?:lunes|martes|miércoles|jueves|viernes|sábado|domingo)|\d{4}-\d{2}-\d{2})$/iu.exec(sentence);
  const named = /^(quizás? )?(.+?) (?:será|queda|pasa) (?:para |el )?((?:lunes|martes|miércoles|jueves|viernes|sábado|domingo)|\d{4}-\d{2}-\d{2})$/iu.exec(sentence);
  const english = /^(maybe )?(?:we (?:agreed|decided) (?:that )?)?(.+?) (?:will be|is scheduled for|moves to) (?:on )?((?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d{4}-\d{2}-\d{2})$/iu.exec(sentence);
  const match = agreed ? { subject: agreed[1], date: agreed[2], tentative: false }
    : named ? { subject: named[2], date: named[3], tentative: Boolean(named[1]) }
      : english ? { subject: english[2], date: english[3], tentative: Boolean(english[1]) } : undefined;
  if (match) {
    const topic = match.subject.replace(/^(?:la|el|the) /iu, "").replace(/ (?:el|para)$/iu, "");
    if (!validSubject(topic)) return;
    if (/^\d/u.test(match.date)) {
      const date = new Date(`${match.date}T00:00:00Z`);
      if (!Number.isFinite(date.valueOf()) || !date.toISOString().startsWith(match.date)) return;
    }
    return { kind: "schedule", topic, value: canonical(searchTerm(match.date)), tentative: match.tentative, quote };
  }
  const tentative = /^quizás? (?:la|lo) (?:pasemos|movamos) (?:para |al )?(lunes|martes|miércoles|jueves|viernes|sábado|domingo)$/iu.exec(sentence);
  if (tentative) return { kind: "schedule", topic: null, value: canonical(tentative[1]), tentative: true, quote };
}
