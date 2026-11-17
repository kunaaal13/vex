import type { ChatMessage } from "./messages"
import type { ToolCallView } from "./tool-calls"
import { latestTurnOffers } from "./turn-offers"
import type { TurnTime } from "./turn-times"

/** The composer's suggested next prompt: when one shows and where it comes from. Pure. */

/** A generated suggestion longer than this is cut; a ghost line has to fit the composer. */
export const NEXT_PROMPT_CHARS = 120

/** The recent messages a generated suggestion reads. */
const PROMPT_MESSAGES = 6

/** Each of those messages is cut to this in the prompt. */
const PROMPT_MESSAGE_CHARS = 1_500

/** What the composer may suggest after the newest turn. */
export interface NextPromptPlan {
  turnId: number
  /** The bot's first quick reply (`suggest_replies`); null: ask for a generated one. */
  reply: string | null
}

/**
 * Whether the composer suggests a next prompt, and from what: only after a turn that finished
 * cleanly, while nothing runs and no question or approval card waits. The bot's own first quick
 * reply wins; without one, the caller may fetch a generated suggestion for `turnId`.
 */
export function nextPromptPlan(input: {
  times: readonly TurnTime[]
  calls: readonly ToolCallView[]
  /** Any card still open in the chat (an approval or a question). */
  waiting: boolean
  busy: boolean
}): NextPromptPlan | null {
  if (input.busy || input.waiting) return null

  const last = input.times.at(-1)

  if (!last || last.endedAt === null || last.failed) return null

  const offers = latestTurnOffers(input.times, input.calls)

  return { turnId: last.turnId, reply: offers?.replies?.[0] ?? null }
}

/** The ghost text for a plan: its reply, else the generated suggestion when it is for that turn. */
export function nextPromptText(
  plan: NextPromptPlan | null,
  generated: { turnId: number; text: string | null } | null | undefined,
): string | null {
  if (!plan) return null

  if (plan.reply) return plan.reply

  return generated?.turnId === plan.turnId ? generated.text : null
}

/** Who writes a generated suggestion for a bot's engine. */
export type NextPromptSource = "bot" | "workers-ai" | null

/**
 * A subscription CLI or a Workers AI bot gets one from Workers AI (no key to spend); a bot on the
 * user's own API key writes it with its own (background) model, and none without the key.
 */
export function nextPromptSource(engine: {
  protocol: "ai-sdk" | "acp"
  keyProvider: string | null
  hasKey: boolean
}): NextPromptSource {
  if (engine.protocol === "acp" || engine.keyProvider === null) return "workers-ai"

  return engine.hasKey ? "bot" : null
}

/**
 * The prompt asking for the user's likely next message, from the chat's newest finished
 * messages; null when the chat does not end on a reply.
 */
export function nextPromptPrompt(messages: readonly ChatMessage[]): string | null {
  const done = messages.filter((message) => message.status === "done" && message.text.trim())

  if (done.at(-1)?.role !== "assistant") return null

  const lines = done
    .slice(-PROMPT_MESSAGES)
    .map(
      (message) =>
        `${message.role === "user" ? "User" : "Assistant"}: ${message.text.trim().slice(0, PROMPT_MESSAGE_CHARS)}`,
    )

  return [
    "Here is the end of a chat between a user and their assistant.",
    "Write the one message the user is most likely to send next, in their voice: a short follow-up request or question, at most 12 words.",
    "Reply with that message alone, no quotes or explanation. If there is no natural next message, reply NONE.",
    "",
    ...lines,
  ].join("\n")
}

/** A model's suggestion as one clean line, or null for none (NONE, empty, a refusal-like blurb). */
export function cleanNextPrompt(raw: string): string | null {
  const line = raw.trim().split("\n")[0]?.trim() ?? ""
  const text = line
    .replace(/^(user|next message)\s*:\s*/i, "")
    .replace(/^["“'](.*)["”']$/, "$1")
    .trim()

  if (!text || /^none\.?$/i.test(text)) return null

  return text.length > NEXT_PROMPT_CHARS ? `${text.slice(0, NEXT_PROMPT_CHARS - 1)}…` : text
}
