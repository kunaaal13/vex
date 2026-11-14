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
import type { EventRecord, LogEvent } from "@kriyabot/protocol/event-log"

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
  flushReasoning(host, turnId)

  const record = appendEvent(host.storage, { threadId, turnId, event, at: Date.now() })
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
 * as soon as any other event of the turn arrives, so the log keeps its order. A CLI's `commands`
 * are not logged (CLI turns keep them with `saveCliCommands`).
 */
export function appendEngineEvent(
  host: BotHost,
  threadId: number,
  turnId: number,
  event: EngineEvent,
): void {
  if (event.type === "commands") return

  if (event.type === "usage") recordTokens(host, event.inputTokens, event.outputTokens)

  if (event.type !== "reasoning") {
    append(host, threadId, turnId, event)

    return
  }

  const pending = host.state.reasoning.get(turnId)

  if (pending) {
    pending.delta += event.delta

    return
  }

  host.state.reasoning.set(turnId, { threadId, delta: event.delta })
  setTimeout(() => flushReasoning(host, turnId), REASONING_FLUSH_MS)
}

export function flushReasoning(host: BotHost, turnId: number): void {
  const pending = host.state.reasoning.get(turnId)

  if (!pending) return

  host.state.reasoning.delete(turnId)

  const record = appendEvent(host.storage, {
    threadId: pending.threadId,
    turnId,
    event: { type: "reasoning", delta: pending.delta },
    at: Date.now(),
  })

  publish(host, record)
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
