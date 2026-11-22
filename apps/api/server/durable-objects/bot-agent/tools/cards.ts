import { parseBotAgentName } from "@vex/core/auth/access"
import { isHandoffTool } from "@vex/core/browser/browser-catalog"
import type { CardDecision, EventRecord, LogEvent } from "@vex/core/chat/events"
import { toolLabel } from "@vex/core/connectors/mcp/catalog"
import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import { approvalNotice, questionNotice } from "@vex/core/notify/push-messages"
import {
  CONNECT_APP,
  type ConnectAppBlock,
  ConnectAppCardInput,
  ConnectAppInput,
} from "@vex/core/plugins/schema"
import { socketError } from "@vex/core/protocol/socket-error"
import { AnswerInput } from "@vex/core/rules/schema"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { REQUEST_SECRET } from "@vex/core/tools/secrets"
import { isUndefined } from "@vex/core/utils/guards"
import { toJsonValue } from "@vex/core/utils/json"
import { cardById } from "@vex/server/chat/card-queries"
import { openTurnOf } from "@vex/server/chat/thread-store"
import type { CardRow } from "@vex/server/database/bot-agent"
import { getAgentByName } from "agents"
import { z } from "zod"

import { CARD_REMINDER_SECONDS, CARD_TTL_SECONDS } from "../constants"
import { append, flushReasoning, flushText, publicCallId, publish } from "../conversation/events"
import { pushInbox } from "../conversation/inbox"
import type { BotHost } from "../host"
import type { TurnTools } from "../types"
import { completeCommittedCardAnswer, recordCardAnswer } from "./card-answer"
import { scheduleCardWait, waitForCard } from "./card-wait"

/** Approval cards: answers, reminders and expiry for question, secret and handoff cards. */

/**
 * Settles an open approval card. `always` also saves an allow rule for the tool's action class;
 * a denial's `reason` is logged with the answer and handed to the waiting call.
 */
export async function answer(host: BotHost, input: AnswerInput): Promise<ConnectAppBlock | void> {
  const { cardId, decision, reason, reply } = AnswerInput.parse(input)
  const action = cardById(host.storage, cardId)?.action

  if (action === CONNECT_APP.name && decision !== "deny") {
    if (decision !== "allow")
      throw socketError("invalid_input", "Continue from the connection card")

    return continueWithApp(host, cardId)
  }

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

/** Pauses an interactive turn while the user connects an app in the existing plugin flow. */
export async function connectApp(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): Promise<ToolCallOutcome> {
  const input = ConnectAppInput.safeParse(call.input)
  const owner = parseBotAgentName(host.name)

  if (!input.success || !owner || turn.background || turn.readOnly)
    return { ok: false, output: "An app connection needs the user in this chat." }

  const { toolkit } = input.data
  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const plugin = await hub.pluginForBot({ botId: owner.botId, toolkit })

  turn.stop.signal.throwIfAborted()

  if (
    !plugin ||
    ![...turn.defs.values()].some(
      (tool) => tool.origin.kind === "mcp" && tool.origin.serverId === plugin.serverId,
    )
  )
    return { ok: false, output: "This chat cannot use that app. Check its access in bot settings." }

  if (plugin.row.state === "connected" || plugin.row.state === "ready")
    return { ok: true, output: "This app is ready. Use Composio to find its tools." }

  if (plugin.row.state === "unavailable")
    return { ok: false, output: "Composio cannot connect this app." }

  const cardId = publicCallId(host, turn.turnId, call.callId)
  const record = append(host, turn.threadId, turn.turnId, {
    type: "approval",
    cardId,
    action: CONNECT_APP.name,
    detail: `Connect ${plugin.row.label}`,
    input: toJsonValue({ toolkit, serverId: plugin.serverId }),
  })

  if (record.event.type !== "approval")
    return { ok: false, output: "The connection request could not be shown safely." }

  const decision = await waitOnBotCard(host, cardId, turn.stop.signal, (choice) => choice)

  return decision === "allow"
    ? { ok: true, output: "The app is connected. Use Composio to continue." }
    : { ok: false, output: "The app was not connected. Do not request it again this turn." }
}

async function continueWithApp(host: BotHost, cardId: string): Promise<ConnectAppBlock | void> {
  const card = cardById(host.storage, cardId)
  const owner = parseBotAgentName(host.name)

  if (!card || !owner || !canNotifyCard(host, card)) return

  const [event] = host.sql`SELECT payload FROM events WHERE seq = ${card.opened_seq}`
  const { payload } = z.object({ payload: z.string() }).parse(event)
  const { input } = z.object({ input: ConnectAppCardInput }).parse(JSON.parse(payload))
  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const plugin = await hub.pluginForBot({ botId: owner.botId, toolkit: input.toolkit })
  const current = cardById(host.storage, cardId)

  if (!current || !canNotifyCard(host, current)) return

  if (plugin?.serverId !== input.serverId) return "access_changed"

  if (plugin.row.state !== "connected") return "connection_required"

  settleCard(host, cardId, "allow")
}

/** Scheduled when a card opens; closes it as `expired` if nobody answered. */
export function expireCard(host: BotHost, payload: { cardId: string }): void {
  settleCard(host, payload.cardId, "expired")
}

/** Scheduled: a card still open hours later gets one more push, replacing the first. */
export async function remindCard(host: BotHost, payload: { cardId: string }): Promise<void> {
  await pushCard(host, payload.cardId, true)
}

/** Queues a notice for one open card through the user's hub. */
export async function pushCard(
  host: BotHost,
  cardId: string,
  reminder: boolean,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return

  const owner = parseBotAgentName(host.name)
  const card = cardById(host.storage, cardId)

  if (!owner || !card || !canNotifyCard(host, card)) return

  try {
    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
    const bot = await hub.getBot(owner.botId)

    if (!bot || signal?.aborted || !hasOpenCard(host, { cardId })) return

    // A handoff needs the Live View and a secret needs its card.
    const notice =
      card.action === ASK_USER.name
        ? questionNotice(bot, { id: card.id, threadId: card.thread_id }, reminder)
        : approvalNotice(
            bot,
            toolLabel(card.action),
            card.id,
            reminder,
            !isHandoffTool(card.action) &&
              card.action !== REQUEST_SECRET.name &&
              card.action !== CONNECT_APP.name,
            card.thread_id,
          )

    await hub.notify(notice)
  } catch {
    // Unavailable notification delivery must not interrupt the waiting tool.
  }
}

/** Waits on one question or masked card, owned by this exact tool invocation. */
export function waitOnBotCard<Answer>(
  host: BotHost,
  cardId: string,
  signal: AbortSignal,
  asAnswer: (decision: CardDecision, reply: string | undefined) => Answer,
): Promise<Answer> {
  let waiter: ((decision: CardDecision, reason?: string, reply?: string) => void) | undefined

  return waitForCard<Answer>(
    {
      register: (resolve) => {
        waiter = (decision, _reason, reply) => resolve(asAnswer(decision, reply))
        host.state.waiting.set(cardId, waiter)
      },
      schedule: () =>
        scheduleCardWait(signal, {
          expiryAlarm: () => host.schedule(CARD_TTL_SECONDS, "expireCard", { cardId }),
          reminderAlarm: () => host.schedule(CARD_REMINDER_SECONDS, "remindCard", { cardId }),
          open: () => hasOpenCard(host, { cardId }),
          announce: () => host.waitUntil(pushCard(host, cardId, false, signal)),
        }),
      expire: () => settleCard(host, cardId, "expired"),
      remove: () => {
        if (host.state.waiting.get(cardId) === waiter) host.state.waiting.delete(cardId)
      },
    },
    signal,
  )
}

/** DO-only delivery preflight: an answered/expired card must not produce a delayed push. */
export function hasOpenCard(host: BotHost, input: { cardId: string }): boolean {
  const { cardId } = AnswerInput.pick({ cardId: true }).parse(input)
  const card = cardById(host.storage, cardId)

  return card !== null && canNotifyCard(host, card)
}

function canNotifyCard(host: BotHost, card: CardRow): boolean {
  if (card.state !== "open") return false

  // A raw open row can survive a failed expiry on Stop. Never nudge for a card that once
  // belonged to an interactive tool but no longer has a live waiter.
  const interactive =
    card.action === ASK_USER.name ||
    card.action === REQUEST_SECRET.name ||
    card.action === CONNECT_APP.name ||
    isHandoffTool(card.action)

  if (!interactive) return true

  const turn = host.state.running.get(card.turn_id)

  return (
    turn?.threadId === card.thread_id &&
    !turn.stop.signal.aborted &&
    host.state.waiting.has(card.id) &&
    !host.state.pendingClosures.has(card.thread_id) &&
    openTurnOf(host.storage, card.thread_id)?.id === card.turn_id
  )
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

  flushText(host, card.turn_id)
  flushReasoning(host, card.turn_id)
  recordCardAnswer(host, card, event, (record) => announceCardAnswer(host, record))
}

/** For a card answer already committed alongside another durable update. */
export function publishCommittedCardAnswer(host: BotHost, record: EventRecord): void {
  completeCommittedCardAnswer(host, record, (event) => announceCardAnswer(host, event))
}

function announceCardAnswer(host: BotHost, record: EventRecord): void {
  pushInbox(host)
  publish(host, record)
}
