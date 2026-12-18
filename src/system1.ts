import { z } from "zod/v4";
import { canonical, extractDecision } from "./decisions.js";

export const windowSchema = z.array(z.strictObject({
  role: z.enum(["user", "assistant"]),
  text: z.string().max(1600).refine(text => Boolean(text.trim())),
})).min(1).max(4).refine(messages => messages.reduce((n, m) => n + m.text.length, 0) <= 1600);

export type Window = z.infer<typeof windowSchema>;
const label = z.enum(["explicit", "tentative", "none", "abstain"]);
type Label = z.infer<typeof label>;
export type Classifier = (messages: Window) => Promise<Label>;

// Indices refer to the caller's window, never to the persistent store.
export async function classifyWindow(input: unknown, classify?: Classifier) {
  const messages = windowSchema.parse(input);
  const index = messages.length - 1;
  const last = messages[index];
  const previous = messages[index - 1];
  const result = (kind: Label, reason: string, evidence: number[] = []) => ({
    kind, reason, evidence,
    action: kind === "abstain" ? "defer" : kind === "none" ? "ignore" : "propose",
  });
  if (last.role !== "user") return result("none", "no-user-reply");
  const text = canonical(last.text);
  const context = canonical(previous?.text ?? "");
  if (previous?.role === "user" && /\b(?:fictici[oa]|fictional|sample copy)\b/u.test(context)) {
    return result("abstain", "possible-example");
  }
  if (/^(?:no (?:decidimos|acordamos)|we (?:did not|didn't) agree|thanks for the suggestion)\b/u.test(text)
      && !/[,;]|\b(?:pero|but|instead|ahora|now)\b/u.test(text)) return result("none", "no-agreement");
  if (/^¿?[^.!?;]+[?]$/u.test(text)) return result("none", "question");
  if (/^(?:sí|si|yes|ok|dale|perfecto|go ahead|sounds good|sure|confirmo|adelante|de acuerdo|agreed)(?:,? (?:dale|queda así|with that|sounds good|adelante))?[.!]?$/u.test(text)) {
    if (previous?.role !== "assistant") return result("abstain", "missing-proposal");
    const proposal = context.replace(/[.?!]$/u, "");
    const body = proposal.replace(/^(?:para [^,.?!]+, )?(?:propongo |sugiero |¿(?:usamos|reemplazamos|cambiamos|movemos) |i (?:suggest|propose) |shall we )/u, "");
    if (body === proposal || !/^\p{L}/u.test(body) || /["«»“”]/u.test(proposal)
        || /[,;?!/]|\.\s|\b(?:o|or|and|y|if|si|no|not|pero|but|except|unless|salvo|ejemplo|example)\b/u.test(body)) {
      return result("abstain", "ambiguous-proposal");
    }
    return result("explicit", "confirmation", [index - 1, index]);
  }
  const candidate = extractDecision(last.text);
  if (candidate) return result(candidate.tentative ? "tentative" : "explicit", "rule", [index]);
  if (!classify) return result("abstain", "unresolved");
  const kind = label.parse(await classify(messages));
  return result(kind, "provider", kind === "explicit" || kind === "tentative" ? [index] : []);
}
