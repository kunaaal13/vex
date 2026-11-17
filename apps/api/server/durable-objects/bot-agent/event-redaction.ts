import { LogEvent } from "@vex/core/protocol/event-log"
import { JsonValue } from "@vex/core/protocol/json"
import { isArray, isNumber, isObject, isString } from "@vex/core/shared/guards"
import type { SecretRedactor } from "@vex/core/vault/redact"

import type { TurnRedaction } from "./host"

/** Stable opaque ids keep provider-controlled call ids out of the event log and cards. */
export function publicCallId(state: TurnRedaction | undefined, id: string): string {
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
export function safeLogEvent(
  state: TurnRedaction | undefined,
  turnId: number,
  event: LogEvent,
): LogEvent {
  try {
    return redacted(state, event)
  } catch {
    console.warn(`Turn ${turnId}: hid an un-sanitizable ${event.type} event`)

    return { type: "reasoning", delta: "" }
  }
}

/** Hide secrets in values without modifying keys or protocol discriminators. */
function redacted(state: TurnRedaction | undefined, event: LogEvent): LogEvent {
  if (!state || event.type === "user_msg" || event.type === "answer") return event

  if ("callId" in event) event = { ...event, callId: publicCallId(state, event.callId) }

  if (event.type === "question") event = { ...event, cardId: publicCallId(state, event.cardId) }

  if ("parentCallId" in event && event.parentCallId)
    event = { ...event, parentCallId: publicCallId(state, event.parentCallId) }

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
