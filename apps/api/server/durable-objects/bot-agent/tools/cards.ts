import { parseBotAgentName } from "@vex/core/auth/access"
import { isHandoffTool } from "@vex/core/browser/browser-catalog"
import { toolCallPreview } from "@vex/core/chat/call-preview"
import { describeToolInput } from "@vex/core/chat/cards"
import type { CardDecision, LogEvent } from "@vex/core/chat/events"
import { toolLabel } from "@vex/core/connectors/mcp/catalog"
import type { ToolCallRequest } from "@vex/core/engines/engine"
import type { CallPreview } from "@vex/core/engines/events"
import { approvalNotice, questionNotice } from "@vex/core/notify/push-messages"
import { socketError } from "@vex/core/protocol/socket-error"
import { AnswerInput, SetRuleInput } from "@vex/core/rules/schema"
import { ASK_USER } from "@vex/core/tools/ask-user"
import type { ToolDef } from "@vex/core/tools/schema"
import { REQUEST_SECRET } from "@vex/core/tools/secrets"
import { isUndefined } from "@vex/core/utils/guards"
import { describeVectorCall } from "@vex/core/vector/describe"
import { isVectorTool } from "@vex/core/vector/tools"
import { allowStreak, cardById } from "@vex/server/chat/card-queries"
import { deleteRule, rulesOf, saveRule } from "@vex/server/rules/store"
import { getAgentByName } from "agents"

import { CARD_REMINDER_SECONDS, CARD_TTL_SECONDS } from "../constants"
import { append, publicCallId } from "../conversation/events"
import type { BotHost } from "../host"
import type { TurnTools } from "../types"
import { waitForCard } from "./card-wait"

/** Approval cards: opening one for a call, answers, reminders, expiry and saved rules. */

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

/** Saved rules, as `{ actionClass: mode }`. */
export function listRules(host: BotHost): Record<string, "allow" | "ask" | "block"> {
  return Object.fromEntries(rulesOf(host.storage))
}

export function setRule(host: BotHost, input: SetRuleInput): void {
  const { actionClass, mode } = SetRuleInput.parse(input)

  if (mode === null) deleteRule(host.storage, actionClass)
  else saveRule(host.storage, actionClass, mode, Date.now())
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

/** How the user settled a card a call waited on; `reason` only on a denial with words. */
export interface CardAnswer {
  decision: CardDecision
  reason: string | undefined
}

/** What a CLI's own ask adds to its card. */
export interface CliAsk {
  /** The call drawn readably (a command or a diff). */
  preview: CallPreview | null
  /** The CLI subagent call whose step asks, so the card shows inside that subagent's row. */
  parentCallId: string | null
}

/**
 * Opens an approval card for a call and waits for its answer. A CLI's ask brings its own preview
 * (`cli`); without one, the call is drawn from the arguments (an email, fields).
 */
export async function approve(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
  def: ToolDef,
  cli?: CliAsk,
): Promise<CardAnswer> {
  const redactor = host.state.redactions.get(turn.turnId)?.redactor

  if (redactor && redactor.text(def.name) !== def.name)
    return { decision: "deny", reason: "The tool name could not be shown safely." }

  const cardId = publicCallId(host, turn.turnId, call.callId)

  const approval: Extract<LogEvent, { type: "approval" }> = {
    type: "approval",
    cardId,
    action: def.name,
    detail: describeVectorCall(def.name, call.input) ?? describeToolInput(call.input),
    allowedBefore: allowStreak(host.storage, def.name),
  }

  // Vector's cards draw a preview of the plan from its arguments; others draw the call itself.
  if (isVectorTool(def.name)) approval.input = call.input

  const drawn = isVectorTool(def.name) ? null : (cli?.preview ?? toolCallPreview(call.input))

  if (drawn) approval.preview = drawn

  if (cli?.parentCallId) approval.parentCallId = cli.parentCallId

  const record = append(host, turn.threadId, turn.turnId, approval)

  // Redaction may downgrade the approval to a harmless event. Waiting then leaves a card nobody
  // can answer, so fail this call instead of hanging on an answer that will never be logged.
  if (record.event.type !== "approval")
    return { decision: "deny", reason: "The approval could not be shown safely." }

  const decided = await waitForCard<CardAnswer>({
    register: (resolve) => {
      host.state.waiting.set(cardId, (decision, reason) => resolve({ decision, reason }))
    },
    schedule: async () => {
      await host.schedule(CARD_TTL_SECONDS, "expireCard", { cardId })
      await host.schedule(CARD_REMINDER_SECONDS, "remindCard", { cardId })

      if ([...host.getConnections()].length === 0) {
        host.waitUntil(pushCard(host, turn.userId, cardId, def.name, false))
      }
    },
    expire: () => settleCard(host, cardId, "expired"),
    remove: () => {
      host.state.waiting.delete(cardId)
    },
  })

  if (decided.decision === "always") saveRule(host.storage, def.actionClass, "allow", Date.now())

  return decided
}
