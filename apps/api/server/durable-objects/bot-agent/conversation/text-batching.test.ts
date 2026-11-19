import { afterEach, expect, test } from "bun:test"

import { REDACTED, SecretRedactor } from "@vex/core/vault/redact"
import { eventsAfter, threadMessages } from "@vex/server/chat/history-store"
import { createThread, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { type BotHost, initialState } from "../host"
import { appendEngineEvent, flushText } from "./events"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function unexpectedCapability(): never {
  throw new Error("This fixture only logs and publishes stream events")
}

/** A bot whose only live parts are the chat log and the state a streamed turn holds. */
function setup(...secrets: string[]) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 100)
  const turnId = startTurn(storage, threadId, 100)
  const published: Parameters<BotHost["broadcast"]>[0][] = []
  const state = initialState()

  state.redactions.set(turnId, { threadId, redactor: new SecretRedactor(secrets), ids: new Map() })
  cleanup.push(() => {
    if (state.inboxTimer) clearTimeout(state.inboxTimer)
  })

  const host: BotHost = {
    name: "text-batching-fixture",
    storage,
    state,
    get env() {
      return unexpectedCapability()
    },
    broadcast(message) {
      published.push(message)
    },
    sql: unexpectedCapability,
    schedule: unexpectedCapability,
    getConnections: unexpectedCapability,
    waitUntil: unexpectedCapability,
    runTurn: unexpectedCapability,
    backgroundTurn: unexpectedCapability,
    drainQueue: unexpectedCapability,
  }

  return { host, threadId, turnId, published }
}

/** The turn's reply as the projection has it. */
function reply(host: BotHost, threadId: number) {
  const message = threadMessages(host.storage, threadId).find((entry) => entry.role === "assistant")

  return message ? { text: message.text, status: message.status } : null
}

test("a burst of text deltas is one event, one message rewrite and one broadcast", () => {
  const { host, threadId, turnId, published } = setup()

  for (const delta of ["Hel", "lo ", "there"]) {
    appendEngineEvent(host, threadId, turnId, { type: "text", delta })
  }

  expect({
    logged: eventsAfter(host.storage, threadId, 0),
    published: published.length,
    reply: reply(host, threadId),
  }).toEqual({ logged: [], published: 0, reply: null })

  flushText(host, turnId)

  expect(eventsAfter(host.storage, threadId, 0).map((row) => row.event)).toEqual([
    { type: "text", delta: "Hello there" },
  ])
  expect(published).toHaveLength(1)
  expect(reply(host, threadId)).toEqual({ text: "Hello there", status: "streaming" })
})

test("held text is logged before the event that ends it, and its tail is masked there", () => {
  const { host, threadId, turnId } = setup("sk_live_0123456789")

  appendEngineEvent(host, threadId, turnId, { type: "text", delta: "the key is sk_live_0123" })
  appendEngineEvent(host, threadId, turnId, {
    type: "tool_start",
    callId: "provider-call",
    name: "read_file",
    input: {},
  })

  expect(eventsAfter(host.storage, threadId, 0).map((row) => row.event)).toEqual([
    { type: "text", delta: "the key is " },
    { type: "text", delta: REDACTED },
    { type: "tool_start", callId: expect.any(String), name: "read_file", input: {} },
  ])
})

test("a finished turn writes its held tail before the reply is marked done", () => {
  const { host, threadId, turnId } = setup("sk_live_0123456789")

  appendEngineEvent(host, threadId, turnId, { type: "text", delta: "the key is sk_live_0123" })
  appendEngineEvent(host, threadId, turnId, { type: "done" })

  expect(eventsAfter(host.storage, threadId, 0).map((row) => row.event)).toEqual([
    { type: "text", delta: "the key is " },
    { type: "text", delta: "sk_live_0123" },
    { type: "done" },
  ])
  expect(reply(host, threadId)).toEqual({ text: "the key is sk_live_0123", status: "done" })
})

test("a delta the redactor holds back entirely waits for the chunk that resolves it", () => {
  const { host, threadId, turnId } = setup("sk_live_0123456789")

  appendEngineEvent(host, threadId, turnId, { type: "text", delta: "sk_live_0123" })
  flushText(host, turnId)

  expect(eventsAfter(host.storage, threadId, 0)).toEqual([])

  appendEngineEvent(host, threadId, turnId, { type: "text", delta: "456789 done" })
  flushText(host, turnId)

  expect(eventsAfter(host.storage, threadId, 0).map((row) => row.event)).toEqual([
    { type: "text", delta: `${REDACTED} done` },
  ])
})
