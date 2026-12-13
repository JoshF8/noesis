// Only a short reply can borrow the immediately preceding assistant message.
export async function previousAssistant(session, event) {
  if (!/^(?:sí|si|dale|ok|perfecto|yes|sure|go ahead|sounds good|that one|esa|ese|confirmo|adelante|de acuerdo|agreed)(?=$|[\s,.!])/iu
    .test(event.prompt.text.trim().normalize("NFC"))) return;
  const history = await session.context({ sessionID: event.sessionID });
  const last = history.at(-1);
  const previous = last?.id === event.messageID ? history.at(-2) : last;
  if (previous?.type !== "assistant" || previous.error || !previous.time?.completed ||
      previous.content.some(part => part.type === "tool")) return;
  const text = previous.content.filter(part => part.type === "text").map(part => part.text).join("\n").trim();
  if (text && text.length <= 1000 && !/[\p{Cc}]/u.test(text)) return text;
}
