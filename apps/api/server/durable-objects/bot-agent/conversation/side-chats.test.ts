import { afterEach, expect, mock, test } from "bun:test"

import type { SendInput } from "@vex/core/chat/schema"
import { admitUserTurn } from "@vex/server/chat/event-store"
import { createThread, endTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import type { BotHost } from "../host"

let failed = false
const sends: string[] = []

await mock.module("agents", () => ({ getAgentByName: async () => ({}) }))
await mock.module("./chats", () => ({
  send: ({ storage }: BotHost, input: SendInput) => {
    sends.push(input.clientId)

    if (failed) {
      failed = false

      return Promise.reject(new Error("Fixture admission failed"))
    }

    admitUserTurn(storage, input.threadId, input.text, input.clientId, [])

    return Promise.resolve()
  },
}))

const { openSideChat } = await import("./side-chats")
const cleanup: (() => void)[] = []
const QUESTION = "What is the fixture result?"

afterEach(() => {
  for (const close of cleanup.splice(0)) close()

  failed = false
  sends.length = 0
})

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 1)
  const turn = admitUserTurn(storage, threadId, "Fixture parent", "fixture-parent", [])

  endTurn(storage, turn.record.turnId, "done", 2)

  const scheduled: unknown[] = []
  const fixture = {
    storage,
    broadcast: () => undefined,
    waitUntil: () => undefined,
    schedule: async (_when: Date, _callback: string, event: unknown) => {
      scheduled.push(event)
    },
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const host = fixture as unknown as BotHost
  const input = { threadId, text: QUESTION, requestId: "fixture-request" }

  return { host, storage, input, scheduled }
}

test("a first question is retried once on its existing fork after send fails", async () => {
  const { host, storage, input, scheduled } = setup()

  failed = true
  expect(await openSideChat(host, input).catch((cause: unknown) => cause)).toEqual(
    new Error("Fixture admission failed"),
  )
  const conflict = await openSideChat(host, { ...input, text: "A different question" }).catch(
    (cause: unknown) => cause,
  )

  expect(conflict).toEqual(
    new Error(
      "conflict: This side-chat request was already used for a different chat or question.",
    ),
  )

  const side = await openSideChat(host, { ...input, timezone: "Etc/UTC" })

  expect((await openSideChat(host, input)).id).toBe(side.id)
  expect(sends).toEqual([`side:${side.id}`, `side:${side.id}`])
  expect(scheduled).toEqual([{ threadId: side.id }])
  expect(storage.sql.exec("SELECT COUNT(*) AS forks FROM side_chats").one()).toEqual({ forks: 1 })
  expect(
    storage.sql
      .exec("SELECT text FROM messages WHERE thread_id = ? ORDER BY id", side.id)
      .toArray(),
  ).toEqual([{ text: "Fixture parent" }, { text: QUESTION }])
})

test("an unadmitted legacy fork is not resent with an unverifiable question", async () => {
  const { host, storage, input } = setup()

  failed = true
  expect(await openSideChat(host, input).catch((cause: unknown) => cause)).toEqual(
    new Error("Fixture admission failed"),
  )
  storage.sql.exec("UPDATE side_chats SET question_hash = NULL")
  const legacy = await openSideChat(host, input).catch((cause: unknown) => cause)

  expect(legacy).toEqual(
    new Error(
      "conflict: This side chat opened, but its first question was not saved. Open the side chat and send it there.",
    ),
  )
  expect(sends).toHaveLength(1)
})

test("a legacy fork with the first question already admitted stays reusable without sending", async () => {
  const { host, storage, input } = setup()
  const side = await openSideChat(host, input)

  storage.sql.exec("UPDATE side_chats SET question_hash = NULL")
  expect((await openSideChat(host, input)).id).toBe(side.id)
  expect(sends).toHaveLength(1)
})
