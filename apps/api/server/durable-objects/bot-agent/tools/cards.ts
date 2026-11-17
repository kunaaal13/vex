import { parseBotAgentName } from "@vex/core/auth/access"
import { isHandoffTool } from "@vex/core/browser/browser-catalog"
import type { CardDecision, LogEvent } from "@vex/core/chat/events"
import { toolLabel } from "@vex/core/connectors/mcp/catalog"
import { approvalNotice, questionNotice } from "@vex/core/notify/push-messages"
import { socketError } from "@vex/core/protocol/socket-error"
import { AnswerInput } from "@vex/core/rules/schema"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { REQUEST_SECRET } from "@vex/core/tools/secrets"
import { isUndefined } from "@vex/core/utils/guards"
import { cardById } from "@vex/server/chat/card-queries"
import { getAgentByName } from "agents"

import { append } from "../conversation/events"
import type { BotHost } from "../host"

/** Approval cards: answers, reminders and expiry for question, secret and handoff cards. */

/**
 * Settles an open approval card. `always` also saves an allow rule for the tool's action class;
 * a denial's `reason` is logged with the answer and handed to the waiting call.
 */
export function answer(host: BotHost, input: AnswerInput): void {
  const { cardId, decision, reason, reply } = AnswerInput.parse(input)
  const action = cardById(host.storage, cardId)?.action

  // Only saving the value (`provideSecret`) answers a secret card yes.
  if (decision !== "deny" && action === REQUEST_SECRET.name) {
    throw socketError("invalid_input", "Enter the secret on its card")
  }

  if (action === ASK_USER.name) {
    if (decision === "deny") return settleCard(host, cardId, "deny")

    if (decision !== "allow" || isUndefined(reply)) {
      throw socketError("invalid_input", "Pick an answer or type one")
    }

    return settleCard(host, cardId, "allow", undefined, reply)
  }

  settleCard(host, cardId, decision, decision === "deny" ? reason : undefined)
}

/** Scheduled when a card opens; closes it as `expired` if nobody answered. */
export function expireCard(host: BotHost, payload: { cardId: string }): void {
  settleCard(host, payload.cardId, "expired")
}

/** Scheduled: a card still open hours later gets one more push, replacing the first. */
export async function remindCard(host: BotHost, payload: { cardId: string }): Promise<void> {
  const card = cardById(host.storage, payload.cardId)
  const owner = parseBotAgentName(host.name)

  if (card?.state !== "open" || !owner) return

  await pushCard(host, owner.userId, card.id, card.action, true)
}

/** Sends the approval push for one card through the user's hub. Never throws. */
export async function pushCard(
  host: BotHost,
  userId: string,
  cardId: string,
  action: string,
  reminder: boolean,
) {
  const owner = parseBotAgentName(host.name)
  const hub = await getAgentByName(host.env.USER_HUB, userId)
  const bot = owner ? await hub.getBot(owner.botId) : null

  if (!bot) return

  const question = action === ASK_USER.name ? cardById(host.storage, cardId)?.detail : undefined

  if (!isUndefined(question)) {
    await hub.notify(questionNotice(bot, question, cardId, reminder)).catch(() => undefined)

    return
  }

  await hub
    .notify(
      // A handoff needs the page (the Live View) and a secret its card, so no answer buttons.
      approvalNotice(
        bot,
        toolLabel(action),
        cardId,
        reminder,
        !isHandoffTool(action) && action !== REQUEST_SECRET.name,
      ),
    )
    .catch(() => undefined)
}

/** DO-only delivery preflight: an answered/expired card must not produce a delayed push. */
export function hasOpenCard(host: BotHost, input: { cardId: string }): boolean {
  const { cardId } = AnswerInput.pick({ cardId: true }).parse(input)

  return cardById(host.storage, cardId)?.state === "open"
}

export function settleCard(
  host: BotHost,
  cardId: string,
  decision: CardDecision,
  reason?: string,
  reply?: string,
): void {
  const card = cardById(host.storage, cardId)

  if (!card) throw socketError("not_found", "No such card")

  if (card.state !== "open") return

  const event: Extract<LogEvent, { type: "answer" }> = { type: "answer", cardId, decision }

  if (!isUndefined(reason)) event.reason = reason

  if (!isUndefined(reply)) event.reply = reply

  append(host, card.thread_id, card.turn_id, event)

  host.state.waiting.get(cardId)?.(decision, reason, reply)
  host.state.waiting.delete(cardId)
}
