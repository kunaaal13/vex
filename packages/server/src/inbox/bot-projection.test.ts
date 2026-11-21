import { expect, test } from "bun:test"

import { compactRecords } from "@vex/core/chat/replay"
import { appendEvent } from "@vex/server/chat/event-store"
import { eventsAfter, lastSeqOf } from "@vex/server/chat/history-store"
import { createThread, endTurn, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { inboxItems, markSeen } from "./bot-projection"

function reply(storage: DurableObjectStorage, threadId: number, text: string, at: number) {
  const turnId = startTurn(storage, threadId, at)

  appendEvent(storage, { threadId, turnId, at, event: { type: "text", delta: text } })
  const done = appendEvent(storage, { threadId, turnId, at, event: { type: "done" } })

  endTurn(storage, turnId, "done", at)

  return done
}

test("only an actual cursor from this chat advances what the inbox marks seen", () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, BOT_AGENT_MIGRATIONS)
    const threadId = createThread(storage, 1)
    const other = createThread(storage, 1)
    const first = reply(storage, threadId, "First reply", 2)
    const otherReply = reply(storage, other, "Other reply", 3)
    const seen = () =>
      storage.sql.exec("SELECT seq FROM thread_seen WHERE thread_id = ?", threadId).toArray()[0]
        ?.seq ?? null
    const unread = () =>
      inboxItems(storage, 1, (_action, detail) => detail)
        .filter((item) => item.kind === "unread" && item.threadId === threadId)
        .map((item) => item.text)

    appendEvent(storage, {
      threadId,
      turnId: first.turnId,
      at: 4,
      event: { type: "usage", inputTokens: 1, outputTokens: 1 },
    })
    const rawCursor = lastSeqOf(storage, threadId)

    expect(unread()).toEqual(["First reply"])
    expect(compactRecords(eventsAfter(storage, threadId, 0)).at(-1)?.seq).toBe(first.seq)
    expect(rawCursor).toBeGreaterThan(first.seq)

    for (const invalid of [otherReply.seq, rawCursor + 10, 0]) {
      markSeen(storage, threadId, invalid)
      expect(seen()).toBeNull()
    }

    markSeen(storage, threadId, first.seq)
    expect(seen()).toBe(first.seq)
    expect(unread()).toEqual([])
    markSeen(storage, threadId, rawCursor)
    markSeen(storage, threadId, rawCursor + 10)
    markSeen(storage, threadId, first.seq)
    expect(seen()).toBe(rawCursor)

    reply(storage, threadId, "Later reply", 5)
    expect(unread()).toEqual(["Later reply"])
  } finally {
    close()
  }
})

test("quiet check-ins do not displace the latest real unread reply", () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, BOT_AGENT_MIGRATIONS)
    const threadId = createThread(storage, 1)
    const unread = () =>
      inboxItems(storage, 1, (_action, detail) => detail)
        .filter((item) => item.kind === "unread")
        .map((item) => item.text)

    reply(storage, threadId, "First report", 2)
    reply(storage, threadId, "NOTHING", 3)
    expect(unread()).toEqual(["First report"])
    reply(storage, threadId, "\nNOTHING\t", 4)
    expect(unread()).toEqual(["First report"])

    const latest = reply(storage, threadId, "New report", 5)

    expect(unread()).toEqual(["New report"])
    markSeen(storage, threadId, latest.seq)
    reply(storage, threadId, " NOTHING ", 6)
    expect(unread()).toEqual([])

    reply(storage, threadId, "nothing!", 7)
    expect(unread()).toEqual(["nothing!"])
    reply(storage, threadId, "NOTHING", 8)
    expect(unread()).toEqual(["nothing!"])
  } finally {
    close()
  }
})

test("quiet-only chats produce no inbox item and do not bypass a failed reply", () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, BOT_AGENT_MIGRATIONS)
    const quietOnly = createThread(storage, 1)
    const threadId = createThread(storage, 1)
    const kinds = () => inboxItems(storage, 1, (_action, detail) => detail).map(({ kind }) => kind)

    reply(storage, quietOnly, " NOTHING ", 2)
    expect(kinds()).toEqual([])
    reply(storage, threadId, "Earlier report", 3)
    const turnId = startTurn(storage, threadId, 4)

    appendEvent(storage, { threadId, turnId, at: 4, event: { type: "text", delta: "Running" } })
    expect(kinds()).toEqual(["working"])
    appendEvent(storage, {
      threadId,
      turnId,
      at: 5,
      event: { type: "error", message: "Fixture failure" },
    })
    endTurn(storage, turnId, "error", 5)
    expect(kinds()).toEqual(["failed"])
    reply(storage, threadId, "NOTHING", 6)
    expect(kinds()).toEqual([])
  } finally {
    close()
  }
})
