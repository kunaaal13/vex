import { afterEach, describe, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { sqliteStorage } from "@kriyabot/test-support/sqlite-storage"

import { type ApprovalCard, SUGGEST_ALWAYS_AFTER, suggestsAlways } from "./cards"
import { allowStreak } from "./event-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A bot whose `cards` hold the given states for one tool, oldest first. */
function withCards(states: readonly string[]) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  states.forEach((state, index) => {
    storage.sql.exec(
      "INSERT INTO cards (id, thread_id, turn_id, action, detail, state, opened_seq) VALUES (?, 1, 1, 'web_fetch', '', ?, ?)",
      `c${index}`,
      state,
      index + 1,
    )
  })

  return storage
}

describe("always-allow suggestion", () => {
  test("the streak counts approvals since the last denial; expiries do not break it", () => {
    expect(
      allowStreak(withCards(["allowed", "denied", "allowed", "expired", "allowed"]), "web_fetch"),
    ).toBe(2)
    expect(allowStreak(withCards(["allowed", "allowed"]), "web_fetch")).toBe(2)
    expect(allowStreak(withCards(["allowed"]), "memory_write")).toBe(0)
  })

  test("only an open card past the threshold suggests it", () => {
    const card: ApprovalCard = {
      id: "c",
      threadId: 1,
      turnId: 1,
      action: "web_fetch",
      detail: "",
      allowedBefore: SUGGEST_ALWAYS_AFTER,
      state: "open",
      openedSeq: 1,
      closedSeq: null,
    }

    expect(suggestsAlways(card)).toBe(true)
    expect(suggestsAlways({ ...card, allowedBefore: SUGGEST_ALWAYS_AFTER - 1 })).toBe(false)
    expect(suggestsAlways({ ...card, state: "allowed" })).toBe(false)
  })
})
