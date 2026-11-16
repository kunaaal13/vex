import { openCards } from "@vex/chat/event-store"
import type { ToolCallOutcome, ToolCallRequest } from "@vex/engines/engine"
import type { CardDecision } from "@vex/protocol/event-log"
import { toJsonValue } from "@vex/protocol/json"
import {
  ASK_USER,
  ASK_USER_BACKGROUND,
  AskUserInput,
  askUserOutput,
  composerAnswer,
} from "@vex/tools/ask-user"

import { pushCard, settleCard } from "./cards"
import { CARD_REMINDER_SECONDS, CARD_TTL_SECONDS } from "./constants"
import { append, publicCallId } from "./events"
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

  const cardId = publicCallId(host, turn.turnId, call.callId)

  const record = append(host, turn.threadId, turn.turnId, {
    type: "approval",
    cardId,
    action: ASK_USER.name,
    detail: parsed.data.question,
    input: toJsonValue(parsed.data),
  })

  // Redaction may downgrade the approval to a text event. Waiting then leaves a card nobody can
  // answer, so fail this call instead of hanging on an answer that will never be logged.
  if (record.event.type !== "approval")
    return { ok: false, output: "The question could not be shown safely." }

  const answered = new Promise<QuestionAnswer>((resolve) =>
    host.state.waiting.set(cardId, (decision, _reason, reply) => resolve({ decision, reply })),
  )

  await host.schedule(CARD_TTL_SECONDS, "expireCard", { cardId })
  await host.schedule(CARD_REMINDER_SECONDS, "remindCard", { cardId })

  // Nobody is looking at this bot right now: tell the user's apps.
  if ([...host.getConnections()].length === 0) {
    host.waitUntil(pushCard(host, turn.userId, cardId, ASK_USER.name, false))
  }

  const { decision, reply } = await answered

  return { ok: decision === "allow", output: askUserOutput(decision, reply) }
}

/**
 * A chat message sent while a question card waits in that chat answers it (`composerAnswer`):
 * the message joins the waiting turn's log as the user's own, then the card closes with its text
 * as the reply, which the `ask_user` call hands the model. Returns that turn, or null when the
 * message does not answer a question and should queue as usual.
 */
export function answerFromComposer(
  host: BotHost,
  message: { threadId: number; text: string; clientId: string; files: number },
): number | null {
  const found = composerAnswer({
    cards: openCards(host.storage),
    threadId: message.threadId,
    text: message.text,
    files: message.files,
  })

  if (!found) return null

  append(host, message.threadId, found.turnId, {
    type: "user_msg",
    text: message.text,
    clientId: message.clientId,
  })
  settleCard(host, found.cardId, "allow", undefined, found.reply)

  return found.turnId
}
