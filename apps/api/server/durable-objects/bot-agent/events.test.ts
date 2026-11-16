import { expect, mock, test } from "bun:test"

import { messageChangeFor } from "@vex/chat/messages"
import type { EventRecord } from "@vex/protocol/event-log"
import { REDACTED, SecretRedactor } from "@vex/vault/redact"

import { type BotHost, initialState } from "./host"

// The import chain reaches `agents`, which needs the Workers runtime; stub it before loading.
await mock.module("agents", () => ({
  getAgentByName: async () => ({ setBotInbox: async () => {} }),
  DurableObjectOAuthClientProvider: class {},
}))

const { safeLogEvent } = await import("./events")

/** A host with one turn whose redactor hides `secrets`. */
function hostWithRedactor(...secrets: string[]): BotHost {
  const state = initialState()

  state.redactions.set(1, {
    threadId: 7,
    redactor: new SecretRedactor(secrets),
    ids: new Map(),
  })

  return { state } as unknown as BotHost
}

test("an un-sanitizable approval is recorded as empty reasoning, not thrown", () => {
  const secret = "sk_live_0123456789"
  const host = hostWithRedactor(secret)

  const safe = safeLogEvent(host, 1, {
    type: "approval",
    cardId: "card-1",
    action: `Run ${secret}`,
    detail: "deploys the app",
  })

  expect(safe).toEqual({ type: "reasoning", delta: "" })
  expect(JSON.stringify(safe)).not.toContain(secret)
})

test("an un-sanitizable event never echoes a secret equal to the redaction marker", () => {
  const host = hostWithRedactor(REDACTED)

  const safe = safeLogEvent(host, 1, {
    type: "approval",
    cardId: "card-1",
    action: `Run ${REDACTED}`,
    detail: "deploys the app",
  })

  expect(safe).toEqual({ type: "reasoning", delta: "" })
  expect(JSON.stringify(safe)).not.toContain(REDACTED)
})

test("the hidden-event placeholder opens no assistant message", () => {
  const host = hostWithRedactor("sk_live_0123456789")
  const safe = safeLogEvent(host, 1, {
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
  const host = hostWithRedactor(secret)

  const safe = safeLogEvent(host, 1, {
    type: "approval",
    cardId: "card-1",
    action: "Deploy",
    detail: `uses ${secret}`,
  })

  expect(safe.type).toBe("approval")

  if (safe.type === "approval") expect(safe.detail).not.toContain(secret)
})
