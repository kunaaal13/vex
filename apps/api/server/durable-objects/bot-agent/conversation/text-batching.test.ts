import { afterEach, expect, mock, test } from "bun:test"

import { REDACTED, SecretRedactor } from "@vex/core/vault/redact"
import { createThread, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import type { BotHost } from "../host"

// `agents` ships Cloudflare-only entry points, and this test needs no Durable Object: the Inbox
// push is the only thing that would reach it.
await mock.module("agents", () => ({ getAgentByName: async () => ({}) }))

const { appendEngineEvent, flushText } = await import("./events")

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A bot whose only live parts are the chat log and the state a streamed turn holds. */
function setup(...secrets: string[]) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 100)
  const turnId = startTurn(storage, threadId, 100)
  const published: string[] = []

  const host = {
    name: "u1:1",
    storage,
    env: {},
    state: {
      redactions: new Map([
        [turnId, { threadId, redactor: new SecretRedactor(secrets), ids: new Map() }],
      ]),
      reasoning: new Map(),
      text: new Map(),
      running: new Map([[turnId, { lastEventType: null, lastActivity: 0 }]]),
      // A truthy timer keeps the inbox push away: this test has no UserHub.
      inboxTimer: {},
    },
    sql: () => [],
    broadcast: (message: string) => published.push(message),
    waitUntil: () => undefined,
  } as unknown as BotHost

  return { host, threadId, turnId, published }
}

/** The turn's log, oldest first, with each payload decoded. */
function logged(host: BotHost, turnId: number) {
  return host.storage.sql
    .exec("SELECT seq, type, payload FROM events WHERE turn_id = ? ORDER BY seq", turnId)
    .toArray()
    .map((row) => ({
      seq: row.seq as number,
      type: row.type as string,
      event: JSON.parse(row.payload as string) as unknown,
    }))
}

/** The turn's reply as the projection has it. */
function reply(host: BotHost, turnId: number) {
  const [row] = host.storage.sql
    .exec("SELECT text, status FROM messages WHERE turn_id = ?", turnId)
    .toArray()

  return row ? { text: row.text as string, status: row.status as string } : null
}

test("a burst of text deltas is one event, one message rewrite and one broadcast", () => {
  const { host, threadId, turnId, published } = setup()

  for (const delta of ["Hel", "lo ", "there"]) {
    appendEngineEvent(host, threadId, turnId, { type: "text", delta })
  }

  expect({
    logged: logged(host, turnId),
    published: published.length,
    reply: reply(host, turnId),
  }).toEqual({ logged: [], published: 0, reply: null })

  flushText(host, turnId)

  expect(logged(host, turnId).map((row) => row.event)).toEqual([
    { type: "text", delta: "Hello there" },
  ])
  expect(published).toHaveLength(1)
  expect(reply(host, turnId)).toEqual({ text: "Hello there", status: "streaming" })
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

  expect(logged(host, turnId).map((row) => row.event)).toEqual([
    { type: "text", delta: "the key is " },
    { type: "text", delta: REDACTED },
    { type: "tool_start", callId: expect.any(String), name: "read_file", input: {} },
  ])
})

test("a finished turn writes its held tail before the reply is marked done", () => {
  const { host, threadId, turnId } = setup("sk_live_0123456789")

  appendEngineEvent(host, threadId, turnId, { type: "text", delta: "the key is sk_live_0123" })
  appendEngineEvent(host, threadId, turnId, { type: "done" })

  expect(logged(host, turnId).map((row) => row.event)).toEqual([
    { type: "text", delta: "the key is " },
    { type: "text", delta: "sk_live_0123" },
    { type: "done" },
  ])
  expect(reply(host, turnId)).toEqual({ text: "the key is sk_live_0123", status: "done" })
})

test("a delta the redactor holds back entirely waits for the chunk that resolves it", () => {
  const { host, threadId, turnId } = setup("sk_live_0123456789")

  appendEngineEvent(host, threadId, turnId, { type: "text", delta: "sk_live_0123" })
  flushText(host, turnId)

  expect(logged(host, turnId)).toEqual([])

  appendEngineEvent(host, threadId, turnId, { type: "text", delta: "456789 done" })
  flushText(host, turnId)

  expect(logged(host, turnId).map((row) => row.event)).toEqual([
    { type: "text", delta: `${REDACTED} done` },
  ])
})
