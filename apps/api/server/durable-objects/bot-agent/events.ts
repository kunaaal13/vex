import { parseBotAgentName } from "@kriyabot/auth/access"
import { addTokens } from "@kriyabot/auth/usage"
import {
  appendEvent,
  listThreads,
  startTurn,
  titleFromFirstMessage,
} from "@kriyabot/chat/event-store"
import { forBrowser } from "@kriyabot/chat/replay"
import type { AttachmentRef } from "@kriyabot/protocol/attachments"
import type { ServerMessage } from "@kriyabot/protocol/bot-socket"
import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import { type EventRecord, LogEvent } from "@kriyabot/protocol/event-log"
import { isUndefined } from "@kriyabot/shared/guards"

import { ACTIVITY_EVENTS, INBOX_EVENTS, REASONING_FLUSH_MS } from "./constants"
import type { BotHost } from "./host"
import { pushInbox } from "./inbox"

/** The event log: appending events, merging reasoning deltas and publishing to browsers. */

export function append(
  host: BotHost,
  threadId: number,
  turnId: number,
  event: LogEvent,
): EventRecord {
  // Text the redactor held back, then merged reasoning, are older than this event.
  if (event.type !== "text") flushHeldText(host, turnId)

  flushReasoning(host, turnId, true)

  const record = appendEvent(host.storage, {
    threadId,
    turnId,
    event: redacted(host, turnId, event),
    at: Date.now(),
  })
  const running = host.state.running.get(turnId)

  // The Inbox shows what a turn is doing (`turnActivity`): push when it starts or ends a tool,
  // or starts writing, not on every streamed word.
  const newPhase =
    ACTIVITY_EVENTS.has(event.type) || (event.type === "text" && running?.lastEventType !== "text")

  if (running) {
    running.lastActivity = record.at
    running.lastEventType = event.type
  }

  if (INBOX_EVENTS.has(event.type) || newPhase) pushInbox(host)

  publish(host, record)

  return record
}

/**
 * Logs an engine event. Reasoning deltas are merged and written every `REASONING_FLUSH_MS`, or
 * as soon as any other event of the turn arrives, so the log keeps its order. Streamed text and
 * reasoning pass through the turn's redactor, which may hold a tail back until the next chunk
 * shows whether it starts a secret. A CLI's `commands` are not logged (CLI turns keep them with
 * `saveCliCommands`).
 */
export function appendEngineEvent(
  host: BotHost,
  threadId: number,
  turnId: number,
  event: EngineEvent,
): void {
  if (event.type === "commands") return

  if (event.type === "usage") recordTokens(host, event.inputTokens, event.outputTokens)

  const redactor = host.state.redactions.get(turnId)?.redactor

  if (event.type === "text") {
    const delta = redactor ? redactor.stream("text", event.delta) : event.delta

    if (delta !== "") append(host, threadId, turnId, { type: "text", delta })

    return
  }

  if (event.type !== "reasoning") {
    append(host, threadId, turnId, event)

    return
  }

  flushHeldText(host, turnId)

  const delta = redactor ? redactor.stream("reasoning", event.delta) : event.delta
  const pending = host.state.reasoning.get(turnId)

  if (pending) {
    pending.delta += delta

    return
  }

  // All of it held back: the next delta or the final flush writes it.
  if (delta === "") return

  host.state.reasoning.set(turnId, { threadId, delta })
  setTimeout(() => flushReasoning(host, turnId), REASONING_FLUSH_MS)
}

/**
 * Writes the turn's merged reasoning. `final` (another event of the turn arrived) also takes the
 * tail the redactor held back; the timer's flush leaves it for the next delta.
 */
export function flushReasoning(host: BotHost, turnId: number, final = false): void {
  const pending = host.state.reasoning.get(turnId)
  const redaction = host.state.redactions.get(turnId)
  const tail = final && redaction ? redaction.redactor.flush("reasoning") : ""
  const threadId = pending?.threadId ?? redaction?.threadId
  const delta = `${pending?.delta ?? ""}${tail}`

  host.state.reasoning.delete(turnId)

  if (isUndefined(threadId) || delta === "") return

  const record = appendEvent(host.storage, {
    threadId,
    turnId,
    event: { type: "reasoning", delta },
    at: Date.now(),
  })

  publish(host, record)
}

/** Writes the text the turn's redactor held back, once something else of the turn arrives. */
function flushHeldText(host: BotHost, turnId: number): void {
  const redaction = host.state.redactions.get(turnId)
  const held = redaction ? redaction.redactor.flush("text") : ""

  if (!redaction || held === "") return

  const record = appendEvent(host.storage, {
    threadId: redaction.threadId,
    turnId,
    event: { type: "text", delta: held },
    at: Date.now(),
  })

  publish(host, record)
}

/**
 * The event with every secret its turn knows hidden, in any field. The user's own words (their
 * message, a card's answer) are logged as they wrote them.
 */
function redacted(host: BotHost, turnId: number, event: LogEvent): LogEvent {
  const redactor = host.state.redactions.get(turnId)?.redactor

  if (!redactor?.active || event.type === "user_msg" || event.type === "answer") return event

  // Matched in the JSON text: every string field at once, by the value's JSON-escaped form.
  const json = JSON.stringify(event)
  const clean = redactor.text(json)

  return clean === json ? event : LogEvent.parse(JSON.parse(clean))
}

export function publish(host: BotHost, record: EventRecord): void {
  const message: ServerMessage = {
    type: "events",
    threadId: record.threadId,
    events: [forBrowser(record)],
  }

  host.broadcast(JSON.stringify(message))
}

export function publishThreads(host: BotHost): void {
  const message: ServerMessage = { type: "threads", threads: listThreads(host.storage) }

  host.broadcast(JSON.stringify(message))
}

export function startUserTurn(
  host: BotHost,
  threadId: number,
  text: string,
  clientId: string,
  attachments: readonly AttachmentRef[] = [],
): number {
  const turnId = startTurn(host.storage, threadId, Date.now())

  const message: Extract<LogEvent, { type: "user_msg" }> = { type: "user_msg", text, clientId }

  if (attachments.length > 0) message.attachments = [...attachments]

  append(host, threadId, turnId, message)

  const title = text || attachments.map((ref) => ref.name).join(", ")

  if (titleFromFirstMessage(host.storage, threadId, title)) publishThreads(host)

  return turnId
}

/** Adds a turn's tokens to the user's monthly usage (the owner's People page). */
export function recordTokens(host: BotHost, input: number, output: number): void {
  const owner = parseBotAgentName(host.name)

  if (!owner) return

  host.waitUntil(
    addTokens(host.env.DB, owner.userId, Date.now(), { input, output }).catch(() => undefined),
  )
}
