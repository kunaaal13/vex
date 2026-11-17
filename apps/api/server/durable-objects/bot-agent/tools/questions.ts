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

import { CARD_REMINDER_SECONDS, CARD_TTL_SECONDS } from "../constants"
import { append, publicCallId } from "../conversation/events"
import type { BotHost } from "../host"
import type { TurnTools } from "../types"
import { waitForCard } from "./card-wait"
import { pushCard, settleCard } from "./cards"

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

  const { decision, reply } = await waitForCard<QuestionAnswer>({
    register: (resolve) => {
      host.state.waiting.set(cardId, (answer, _reason, text) =>
        resolve({ decision: answer, reply: text }),
      )
    },
    schedule: async () => {
      await host.schedule(CARD_TTL_SECONDS, "expireCard", { cardId })
      await host.schedule(CARD_REMINDER_SECONDS, "remindCard", { cardId })

      if ([...host.getConnections()].length === 0) {
        host.waitUntil(pushCard(host, turn.userId, cardId, ASK_USER.name, false))
      }
    },
    expire: () => settleCard(host, cardId, "expired"),
    remove: () => {
      host.state.waiting.delete(cardId)
    },
  })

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
