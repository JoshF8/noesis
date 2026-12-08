export const layaModel = "laya:multilingual@sha256:2840506e1f978aeb696a6f84af43ecc7fca95754cb63a67bafe6132532d384eb";

export function eligibleForLaya(prompt: string): boolean {
  return prompt.length <= 280 &&
    !/[\p{Cc}?¿]/u.test(prompt) && !prompt.startsWith("/") &&
    (prompt.match(/\p{L}+/gu)?.length ?? 0) >= 4;
}

export async function layaSuggestsDecision(prompt: string, port: string, signal: AbortSignal): Promise<boolean> {
  if (!/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65_535) throw new Error("Invalid NOESIS_OLLAYA_PORT");
  const response = await fetch(`http://127.0.0.1:${port}/api/decide`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
    signal,
    body: JSON.stringify({
      model: layaModel,
      state: `user: ${prompt}`,
      questions: {
        decision: {
          type: "choice",
          instructions: "Classify whether the user message contains a self-contained, concrete decision candidate.",
          criteria: {
            none: "A question, an example, a command, a fact, a report of someone else's opinion, or assent without a concrete choice in the message.",
            tentative: "The user tentatively favors a specific option or schedule, but has not confirmed it.",
            explicit: "The user clearly states a specific choice or schedule as settled.",
          },
        },
      },
    }),
  });
  if (!response.ok) throw new Error(`Ollaya returned HTTP ${response.status}`);
  const data = await response.json();
  const choice = data.answers?.decision?.choice;
  if (data.model !== layaModel || data.state_truncated !== false ||
      !["none", "tentative", "explicit"].includes(choice)) {
    throw new Error("Invalid Laya decision classification");
  }
  return choice === "tentative" || choice === "explicit";
}
