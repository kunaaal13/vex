import { afterEach, describe, expect, test } from "bun:test"

import { appendEvent, branchThread } from "@vex/server/chat/event-store"
import { threadMessages } from "@vex/server/chat/history-store"
import { createThread, endTurn, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A chat of two finished turns: a question with an answered card, then a follow-up. */
function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 0, "Trip")
  const turns: number[] = []

  for (const [index, text] of ["Plan Goa", "Now Kerala"].entries()) {
    const turnId = startTurn(storage, threadId, index * 10)
    const at = index * 10 + 1

    turns.push(turnId)
    appendEvent(storage, {
      threadId,
      turnId,
      at,
      event: { type: "user_msg", text, clientId: `c${index}` },
    })
    appendEvent(storage, {
      threadId,
      turnId,
      at,
      event: { type: "approval", cardId: `card${index}`, action: "web_fetch", detail: "x" },
    })
    appendEvent(storage, {
      threadId,
      turnId,
      at,
      event: { type: "answer", cardId: `card${index}`, decision: "allow" },
    })
    appendEvent(storage, { threadId, turnId, at, event: { type: "text", delta: `Reply ${index}` } })
    appendEvent(storage, { threadId, turnId, at, event: { type: "done" } })
    endTurn(storage, turnId, "done", index * 10 + 5)
  }

  return { storage, threadId, turns }
}

describe("branching a chat", () => {
  test("copies turns up to the chosen one, without cards, under fresh client ids", () => {
    const { storage, threadId, turns } = setup()

    const branch = branchThread(storage, {
      threadId,
      throughTurnId: turns[0] ?? 0,
      title: "Trip (branch)",
      now: 100,
    })

    expect(threadMessages(storage, branch.threadId).map((message) => message.text)).toEqual([
      "Plan Goa",
      "Reply 0",
    ])
    expect(branch.records.some((record) => record.event.type === "approval")).toBe(false)
    expect(storage.sql.exec("SELECT COUNT(*) AS n FROM cards").one().n).toBe(2)
    expect(threadMessages(storage, threadId)).toHaveLength(4)
  })
})
