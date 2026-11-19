import { afterEach, describe, expect, test } from "bun:test"

import { appendEvent } from "@vex/server/chat/event-store"
import { createThread, listThreads, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function bot() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  return storage
}

/** One user message in a new turn of the thread, at `at`. */
function say(storage: DurableObjectStorage, threadId: number, at: number, text: string) {
  const turnId = startTurn(storage, threadId, at)

  appendEvent(storage, {
    threadId,
    turnId,
    at,
    event: { type: "user_msg", text, clientId: `c${threadId}:${at}` },
  })
}

describe("listThreads", () => {
  test("takes each chat's activity from its newest event, not its start", () => {
    const storage = bot()
    const older = createThread(storage, 0, "Older")
    const newer = createThread(storage, 0, "Newer")

    say(storage, older, 30, "first")
    say(storage, newer, 60, "second")
    say(storage, older, 40, "third")

    expect(listThreads(storage).map((thread) => [thread.title, thread.lastAt])).toEqual([
      ["Newer", 60],
      ["Older", 40],
    ])
  })

  test("a chat with no events is as old as it is new", () => {
    const storage = bot()
    const empty = createThread(storage, 500, "Fresh")

    expect(listThreads(storage)).toMatchObject([{ id: empty, lastAt: 500 }])
  })

  test("a chat's activity is its newest event even when that predates its start", () => {
    const storage = bot()
    const threadId = createThread(storage, 500, "Branched")

    say(storage, threadId, 100, "copied")

    expect(listThreads(storage).map((thread) => thread.lastAt)).toEqual([100])
  })

  test("an event stamped earlier than the newest one does not move the chat back", () => {
    const storage = bot()
    const threadId = createThread(storage, 0)

    say(storage, threadId, 80, "later")
    say(storage, threadId, 20, "earlier")

    expect(listThreads(storage).map((thread) => thread.lastAt)).toEqual([80])
  })

  test("a chat inserted without a starting time takes one from its first event", () => {
    const storage = bot()

    storage.sql.exec("INSERT INTO threads (id, title, created_at) VALUES (7, 'Seeded', 0)")
    say(storage, 7, 90, "hello")

    expect(listThreads(storage).map((thread) => thread.lastAt)).toEqual([90])
  })
})
