import type { AttachmentRef } from "@vex/core/attachments/schema"
import { parseBotAgentName } from "@vex/core/auth/access"
import type { EventRecord, LogEvent } from "@vex/core/chat/events"
import { forBrowser } from "@vex/core/chat/replay"
import type { EngineEvent } from "@vex/core/engines/events"
import type { ServerMessage } from "@vex/core/protocol/bot-socket"
import { isUndefined } from "@vex/core/utils/guards"
import { REDACTED } from "@vex/core/vault/redact"
import { recordTurn } from "@vex/server/analytics/store"
import { type AdmittedTurn, admitUserTurn, appendEvent } from "@vex/server/chat/event-store"
import { listThreads } from "@vex/server/chat/thread-store"
import { addTokens } from "@vex/server/usage/monthly-turns"

import { ACTIVITY_EVENTS, INBOX_EVENTS, REASONING_FLUSH_MS } from "../constants"
import type { BotHost } from "../host"
import { publicCallId as redactedCallId, safeLogEvent } from "./event-redaction"
import { pushInbox } from "./inbox"

/** The event log: appending events, merging reasoning deltas and publishing to browsers. */

export function append(
  host: BotHost,
  threadId: number,
  turnId: number,
  event: LogEvent,
): EventRecord {
  const endsText =
    event.type === "user_msg" || event.type === "tool_start" || event.type === "engine_switch"

  if (event.type === "done") flushHeldText(host, turnId)
  else if (endsText || event.type === "error") flushHeldText(host, turnId, true)

  const endsReasoning = event.type === "text" || event.type === "user_msg"
  let reasoningBoundary: "continue" | "mask" | "finish" = "continue"

  if (event.type === "done") reasoningBoundary = "finish"
  else if (endsReasoning || event.type === "error") reasoningBoundary = "mask"

  flushReasoning(host, turnId, reasoningBoundary)

  const record = appendEvent(host.storage, {
    threadId,
    turnId,
    event: safeLogEvent(host.state.redactions.get(turnId), turnId, event),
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

  if (event.type === "usage")
    recordTokens(host, { threadId, turnId }, event.inputTokens, event.outputTokens)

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
 * Writes the turn's merged reasoning, keeping a possible secret prefix until it is resolved.
 */
export function flushReasoning(
  host: BotHost,
  turnId: number,
  boundary: "continue" | "mask" | "finish" = "continue",
): void {
  const pending = host.state.reasoning.get(turnId)
  const redaction = host.state.redactions.get(turnId)
  const held = boundary !== "continue" && redaction ? redaction.redactor.flush("reasoning") : ""
  const tail = boundary === "mask" && held && redaction ? redaction.redactor.text(REDACTED) : held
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

/** Writes held text at the end of a turn, or hides it at a boundary between bubbles. */
function flushHeldText(host: BotHost, turnId: number, mask = false): void {
  const redaction = host.state.redactions.get(turnId)
  const held = redaction ? redaction.redactor.flush("text") : ""

  if (!redaction || held === "") return

  const delta = mask ? redaction.redactor.text(REDACTED) : held

  if (!delta) return

  const record = appendEvent(host.storage, {
    threadId: redaction.threadId,
    turnId,
    event: { type: "text", delta },
    at: Date.now(),
  })

  publish(host, record)
}

/** Stable opaque ids keep provider-controlled call ids out of the event log and cards. */
export function publicCallId(host: BotHost, turnId: number, id: string): string {
  return redactedCallId(host.state.redactions.get(turnId), id)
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

/** Publishes the committed first message, inbox change and any new thread title. */
export function publishUserTurn(host: BotHost, admitted: AdmittedTurn): void {
  try {
    pushInbox(host)
    publish(host, admitted.record)

    if (admitted.titled) publishThreads(host)
  } catch {
    // The event is replayable; dispatch must not depend on live delivery.
    console.warn("Could not publish admitted user turn")
  }
}

/** Admits a foreground or continuation message that is not waiting in the queue. */
export function startUserTurn(
  host: BotHost,
  threadId: number,
  text: string,
  clientId: string,
  attachments: readonly AttachmentRef[] = [],
): number {
  const admitted = admitUserTurn(host.storage, threadId, text, clientId, attachments)

  publishUserTurn(host, admitted)

  return admitted.record.turnId
}

/**
 * Adds a turn's tokens to the user's monthly usage (the owner's People page) and to the activity
 * ledger. Neither write is allowed to fail the turn: D1's monthly row is the one that caps spend,
 * and the ledger is derived data the report can do without.
 */
export function recordTokens(
  host: BotHost,
  turn: { threadId: number; turnId: number },
  input: number,
  output: number,
): void {
  const owner = parseBotAgentName(host.name)

  if (!owner) return

  const at = Date.now()

  host.waitUntil(addTokens(host.env.DB, owner.userId, at, { input, output }).catch(() => undefined))
  // `recordTurn` logs and counts a refused write rather than rejecting, so an empty ledger is
  // never mistaken for an idle one.
  host.waitUntil(
    recordTurn(host.env, {
      userId: owner.userId,
      botId: owner.botId,
      threadId: turn.threadId,
      turnId: turn.turnId,
      at,
      inputTokens: input,
      outputTokens: output,
    }),
  )
}
