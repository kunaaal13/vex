import type { ToolCallOutcome, ToolCallRequest } from "@kriyabot/engines/engine"
import type { CardDecision } from "@kriyabot/protocol/event-log"
import { toJsonValue } from "@kriyabot/protocol/json"
import {
  ASK_USER,
  ASK_USER_BACKGROUND,
  AskUserInput,
  askUserOutput,
} from "@kriyabot/tools/ask-user"

import { pushCard } from "./cards"
import { CARD_REMINDER_SECONDS, CARD_TTL_SECONDS } from "./constants"
import { append } from "./events"
import type { BotHost } from "./host"
import type { TurnTools } from "./types"

/** What a settled question card hands back to the waiting call. */
interface QuestionAnswer {
  decision: CardDecision
  reply: string | undefined
}

/**
 * `ask_user`: opens a question card in the chat (the choices, and a field for the user's own
 * words) and waits for the answer. Background turns are refused, since nobody can answer there.
 */
export async function askUser(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): Promise<ToolCallOutcome> {
  const parsed = AskUserInput.safeParse(call.input)

  if (!parsed.success) {
    return { ok: false, output: `Invalid question: ${parsed.error.issues[0]?.message ?? ""}` }
  }

  if (turn.background) return { ok: false, output: ASK_USER_BACKGROUND }

  const cardId = call.callId
  const answered = new Promise<QuestionAnswer>((resolve) =>
    host.state.waiting.set(cardId, (decision, _reason, reply) => resolve({ decision, reply })),
  )

  append(host, turn.threadId, turn.turnId, {
    type: "approval",
    cardId,
    action: ASK_USER.name,
    detail: parsed.data.question,
    input: toJsonValue(parsed.data),
  })

  await host.schedule(CARD_TTL_SECONDS, "expireCard", { cardId })
  await host.schedule(CARD_REMINDER_SECONDS, "remindCard", { cardId })

  // Nobody is looking at this bot right now: tell the user's apps.
  if ([...host.getConnections()].length === 0) {
    host.waitUntil(pushCard(host, turn.userId, cardId, ASK_USER.name, false))
  }

  const { decision, reply } = await answered

  return { ok: decision === "allow", output: askUserOutput(decision, reply) }
}
