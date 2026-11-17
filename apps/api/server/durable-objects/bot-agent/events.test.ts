import { expect, test } from "bun:test"

import { messageChangeFor } from "@vex/core/chat/messages"
import type { EventRecord } from "@vex/core/protocol/event-log"
import { REDACTED, SecretRedactor } from "@vex/core/vault/redact"

import { publicCallId, safeLogEvent } from "./event-redaction"
import type { TurnRedaction } from "./host"

/** One turn's redaction state, without Worker or storage capabilities. */
function turnRedaction(...secrets: string[]): TurnRedaction {
  return {
    threadId: 7,
    redactor: new SecretRedactor(secrets),
    ids: new Map(),
  }
}

test("an un-sanitizable approval is recorded as empty reasoning, not thrown", () => {
  const secret = "sk_live_0123456789"
  const redaction = turnRedaction(secret)

  const safe = safeLogEvent(redaction, 1, {
    type: "approval",
    cardId: "card-1",
    action: `Run ${secret}`,
    detail: "deploys the app",
  })

  expect(safe).toEqual({ type: "reasoning", delta: "" })
  expect(JSON.stringify(safe)).not.toContain(secret)
})

test("an un-sanitizable event never echoes a secret equal to the redaction marker", () => {
  const redaction = turnRedaction(REDACTED)

  const safe = safeLogEvent(redaction, 1, {
    type: "approval",
    cardId: "card-1",
    action: `Run ${REDACTED}`,
    detail: "deploys the app",
  })

  expect(safe).toEqual({ type: "reasoning", delta: "" })
  expect(JSON.stringify(safe)).not.toContain(REDACTED)
})

test("the hidden-event placeholder opens no assistant message", () => {
  const redaction = turnRedaction("sk_live_0123456789")
  const safe = safeLogEvent(redaction, 1, {
    type: "approval",
    cardId: "card-1",
    action: "Run sk_live_0123456789",
    detail: "deploys the app",
  })
  const record: EventRecord = { seq: 1, threadId: 7, turnId: 1, at: 0, event: safe }

  expect(messageChangeFor(record, undefined).kind).toBe("none")
})

test("a sanitizable approval keeps fail-closed redaction", () => {
  const secret = "sk_live_0123456789"
  const redaction = turnRedaction(secret)

  const safe = safeLogEvent(redaction, 1, {
    type: "approval",
    cardId: "card-1",
    action: "Deploy",
    detail: `uses ${secret}`,
  })

  expect(safe.type).toBe("approval")

  if (safe.type === "approval") expect(safe.detail).not.toContain(secret)
})

test("public call ids stay stable across cards and their logged tool events", () => {
  const secret = "sk_live_0123456789"
  const redaction = turnRedaction(secret)
  const callId = publicCallId(redaction, secret)
  const event = safeLogEvent(redaction, 1, {
    type: "tool_start",
    callId: secret,
    name: "read_file",
    input: { path: secret },
  })

  expect(publicCallId(redaction, secret)).toBe(callId)
  expect(event).toEqual({
    type: "tool_start",
    callId,
    name: "read_file",
    input: { path: REDACTED },
  })
  expect(JSON.stringify(event)).not.toContain(secret)
})

test("user messages and answers remain as written", () => {
  const secret = "sk_live_0123456789"
  const redaction = turnRedaction(secret)
  const message = { type: "user_msg", text: secret, clientId: "user-1" } as const
  const answer = { type: "answer", cardId: "card-1", decision: "allow", reply: secret } as const

  expect(safeLogEvent(redaction, 1, message)).toEqual(message)
  expect(safeLogEvent(redaction, 1, answer)).toEqual(answer)
})

test("events outside a redacted turn preserve their identifiers and values", () => {
  const event = { type: "tool_end", callId: "provider-call", ok: true, output: "result" } as const

  expect(publicCallId(undefined, "provider-call")).toBe("provider-call")
  expect(safeLogEvent(undefined, 1, event)).toEqual(event)
})
