import { parseBotAgentName } from "@vex/auth/access"
import { addTokens } from "@vex/auth/usage"
import { appendEvent, listThreads, startTurn, titleFromFirstMessage } from "@vex/chat/event-store"
import { forBrowser } from "@vex/chat/replay"
import type { AttachmentRef } from "@vex/protocol/attachments"
import type { ServerMessage } from "@vex/protocol/bot-socket"
import type { EngineEvent } from "@vex/protocol/engine-event"
import { type EventRecord, LogEvent } from "@vex/protocol/event-log"
import { JsonValue } from "@vex/protocol/json"
import { isArray, isNumber, isObject, isString, isUndefined } from "@vex/shared/guards"
import { REDACTED, type SecretRedactor } from "@vex/vault/redact"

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
    event: safeLogEvent(host, turnId, event),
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
  const state = host.state.redactions.get(turnId)

  if (!state) return id

  const previous = state.ids.get(id)

  if (previous) return previous

  let result = crypto.randomUUID()

  while (state.redactor.text(result) !== result || [...state.ids.values()].includes(result)) {
    result = crypto.randomUUID()
  }

  state.ids.set(id, result)

  return result
}

/** Protocol discriminators are public constants; payloads may contain arbitrary keys and values. */
function redactJson(
  value: JsonValue,
  redactor: SecretRedactor,
  path: string[],
  payload: boolean,
): JsonValue {
  if (isString(value)) {
    const key = path.at(-1)
    const fixed =
      !payload &&
      (key === "type" ||
        key === "kind" ||
        key === "status" ||
        key === "tone" ||
        key === "callId" ||
        key === "cardId" ||
        key === "parentCallId" ||
        (key === "action" && path.length === 1) ||
        (key === "reason" && path.length === 1))

    return fixed ? value : redactor.text(value)
  }

  if (payload && isNumber(value)) {
    const encoded = String(value)
    const clean = redactor.text(encoded)

    return clean === encoded ? value : clean
  }

  if (isArray(value))
    return value.map((item) => redactJson(item, redactor, [...path, "*"], payload))

  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        payload ? redactor.text(key) : key,
        redactJson(
          JsonValue.parse(item),
          redactor,
          [...path, key],
          payload || (path.length === 0 && (key === "input" || key === "output")),
        ),
      ]),
    )

  return value
}

/**
 * Redaction is fail-closed: an event whose raw value cannot be made safe must never reach the log.
 * Keep that one event from ending the turn by recording an empty reasoning delta instead: every
 * secret form is at least eight characters, so it holds no secret, and no projection draws an
 * empty reasoning event as a message. No raw value is logged.
 */
export function safeLogEvent(host: BotHost, turnId: number, event: LogEvent): LogEvent {
  try {
    return redacted(host, turnId, event)
  } catch {
    console.warn(`Turn ${turnId}: hid an un-sanitizable ${event.type} event`)

    return { type: "reasoning", delta: "" }
  }
}

/** Hide secrets in values without modifying keys or protocol discriminators. */
function redacted(host: BotHost, turnId: number, event: LogEvent): LogEvent {
  const state = host.state.redactions.get(turnId)

  if (!state || event.type === "user_msg" || event.type === "answer") return event

  if ("callId" in event) event = { ...event, callId: publicCallId(host, turnId, event.callId) }

  if (event.type === "question")
    event = { ...event, cardId: publicCallId(host, turnId, event.cardId) }

  if ("parentCallId" in event && event.parentCallId)
    event = { ...event, parentCallId: publicCallId(host, turnId, event.parentCallId) }

  if (!state.redactor.active) return event

  if (event.type === "approval" && state.redactor.text(event.action) !== event.action)
    throw new Error("Cannot safely show this approval")

  if (
    event.type === "tool_end" &&
    event.roleChange &&
    (state.redactor.text(event.roleChange.before) !== event.roleChange.before ||
      state.redactor.text(event.roleChange.after) !== event.roleChange.after)
  ) {
    const { roleChange: _, ...safe } = event

    event = safe
  }

  if (
    event.type === "changes" &&
    event.turnRef &&
    state.redactor.text(event.turnRef) !== event.turnRef
  ) {
    const { turnRef: _, ...safe } = event

    event = safe
  }

  const json = JsonValue.parse(JSON.parse(JSON.stringify(event)))
  const clean = redactJson(json, state.redactor, [], false)
  const parsed = LogEvent.safeParse(clean)

  if (parsed.success) return parsed.data

  if (event.type === "note")
    return {
      ...event,
      text: state.redactor.text(event.text) || "…",
      from: { ...event.from, title: state.redactor.text(event.from.title) },
    }

  // Optional structured attachments can fail their format checks after their text is hidden.
  if (event.type === "tool_end")
    return { type: event.type, callId: event.callId, ok: event.ok, output: null }

  throw new Error("Could not safely record an event")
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
