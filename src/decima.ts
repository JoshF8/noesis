import { z } from "zod/v4";
import type { Classifier } from "./system1.js";

export const baseManifest = "04092c1005aefaa65400483b23a264afe11ac617b644c081b3e8dc2badba5bd9";
export const decimaModel = `decima:base@sha256:${baseManifest}`;
export const choiceQuestions = {
  decision: {
    type: "choice",
    instructions: "Classify the final user message using previous turns as context. A final assistant message alone is not a user decision.",
    criteria: {
      none: "No decision candidate supported by the user: a question, negation, fictional example, unapproved assistant suggestion, or assent with no proposal in the window.",
      tentative: "The user tentatively favors a specific option or schedule, but has not confirmed it.",
      explicit: "The user clearly states a specific choice or schedule as settled, or expressly approves a specific proposal in the window.",
    },
  },
};

const score = z.number().min(0).max(1);
const answer = z.object({
  model: z.literal(decimaModel),
  state_truncated: z.literal(false),
  answers: z.object({ decision: z.object({
    choice: z.enum(["none", "tentative", "explicit"]),
    probabilities: z.object({ none: score, tentative: score, explicit: score }),
  }) }),
});

export function deferTentative({ tentative, explicit }: { tentative: number; explicit: number }) {
  return tentative < 0.55 && explicit < 0.20;
}

export function decimaClassifier(signal: AbortSignal): Classifier {
  return async messages => {
    const port = process.env.NOESIS_OLLAYA_PORT ?? "11435";
    if (!/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65535) throw new Error("Invalid NOESIS_OLLAYA_PORT");
    const state = messages.map(({ role, text }) => `${role}: ${text}`).join("\n");
    const response = await fetch(`http://127.0.0.1:${port}/api/decide`, {
      method: "POST", redirect: "error", signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: decimaModel, state, questions: choiceQuestions }),
    });
    if (!response.ok) throw new Error("Ollaya unavailable");
    const { choice, probabilities: p } = answer.parse(await response.json()).answers.decision;
    if (Math.abs(p.none + p.tentative + p.explicit - 1) > 0.001 ||
        p[choice] !== Math.max(p.none, p.tentative, p.explicit)) throw new Error("Invalid Decima scores");
    return choice === "tentative" && deferTentative(p) ? "abstain" : choice;
  };
}
