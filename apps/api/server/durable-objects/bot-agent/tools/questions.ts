import type { CardDecision } from "@vex/core/chat/events"
import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import {
  ASK_USER,
  ASK_USER_BACKGROUND,
  AskUserInput,
  askUserOutput,
  composerAnswer,
} from "@vex/core/tools/ask-user"
import { toJsonValue } from "@vex/core/utils/json"
import { openCards } from "@vex/server/chat/card-queries"
import { openTurnOf } from "@vex/server/chat/thread-store"

import { append, publicCallId } from "../conversation/events"
import type { BotHost } from "../host"
import type { TurnTools } from "../types"
import { settleCard, waitOnBotCard } from "./cards"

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

  turn.stop.signal.throwIfAborted()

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

  const { decision, reply } = await waitOnBotCard<QuestionAnswer>(
    host,
    cardId,
    turn.stop.signal,
    (resolution, text) => ({ decision: resolution, reply: text }),
  )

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
  const open = openTurnOf(host.storage, message.threadId)
  const turn = open && host.state.running.get(open.id)

  if (!turn || turn.stop.signal.aborted || host.state.pendingClosures.has(message.threadId))
    return null

  const found = composerAnswer({
    cards: openCards(host.storage).filter(
      (card) => card.turn_id === turn.turnId && host.state.waiting.has(card.id),
    ),
    threadId: message.threadId,
    text: message.text,
    files: message.files,
  })

  if (!found) return null

  append(host, message.threadId, found.turnId, {
    type: "user_msg",
    text: message.text,
    clientId: message.clientId,
    origin: "user",
  })
  settleCard(host, found.cardId, "allow", undefined, found.reply)

  return found.turnId
}
