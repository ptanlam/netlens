/**
 * The one call to the model, shared by the market summary and the chat. The `AI` binding is
 * passed in: a cron tick never goes through the adapter (the same reason `bindD1` exists).
 */

/** Open weights, and usable on the free daily allowance, which not every Workers AI model is. */
const MODEL = "@cf/openai/gpt-oss-120b";

/** The part of its reply that's read. The generated types only describe the Responses API. */
interface ChatCompletion {
  choices?: { message: { content: string | null }; finish_reason: string }[];
  usage?: unknown;
}

export interface ModelMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** The model's whole reply. Throws with a message fit to show, with no full stop. */
export async function askModel(ai: Ai, job: string, messages: ModelMessage[], maxTokens: number): Promise<string> {
  let reply: ChatCompletion;
  try {
    reply = (await ai.run(MODEL, {
      messages, max_tokens: maxTokens, reasoning_effort: "medium",
    } as never)) as unknown as ChatCompletion;
  } catch (e) {
    // Workers AI's error 3036. Limits reset at 00:00 UTC.
    if (/\b3036\b|daily free allocation/i.test(String(e)))
      throw new Error("Today's free AI allowance is used up. It resets at 07:00 in Vietnam", { cause: e });
    throw e;
  }
  const choice = reply.choices?.[0];
  console.log(`[${job}] ${MODEL} ${JSON.stringify(reply.usage)}`);
  if (choice?.finish_reason !== "stop") throw new Error(`The model stopped early (${choice?.finish_reason ?? "no reply"})`);
  return choice.message.content ?? "";
}
