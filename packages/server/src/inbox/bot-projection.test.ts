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
