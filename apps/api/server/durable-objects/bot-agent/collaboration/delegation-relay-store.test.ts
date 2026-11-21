import { afterEach, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { claimPreparedRelay, relayAtDeadline } from "./delegation-relay-store"

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const close of cleanups.splice(0)) close()
})

function fixture() {
  const { storage, close } = sqliteStorage()

  cleanups.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  return {
    storage,
    add: (task: string, status: "pending" | "answered", answer: string | null) => {
      storage.sql.exec(
        `INSERT INTO delegations
          (task_id, thread_id, turn_id, to_bot_id, to_name, hops, background, status, answer, created_at)
         VALUES (?, 1, 2, 3, 'Helper', 1, 0, ?, ?, 3)`,
        task,
        status,
        answer,
      )
    },
    rows: () =>
      storage.sql
        .exec("SELECT task_id, status, answer, relayed_at FROM delegations ORDER BY task_id")
        .toArray(),
  }
}

test("the deadline can recover a committed answer without replacing it", () => {
  const { storage, add, rows } = fixture()

  add("already-answered", "answered", "Completed")
  add("waiting", "pending", null)
  expect(relayAtDeadline(storage, "already-answered", 10, "Expired")).toBe(2)
  expect(relayAtDeadline(storage, "waiting", 10, "Expired")).toBe(2)
  expect(relayAtDeadline(storage, "missing", 10, "Expired")).toBeNull()
  expect(rows()).toEqual([
    { task_id: "already-answered", status: "answered", answer: "Completed", relayed_at: null },
    { task_id: "waiting", status: "blocked", answer: "Expired", relayed_at: null },
  ])
})

test("competing wakes cannot start a second relay for a claimed batch", () => {
  const { storage, add, rows } = fixture()

  add("ready", "answered", "Completed")
  expect(claimPreparedRelay(storage, 2, new Set(["ready"]), 11)).toBe("claimed")
  expect(claimPreparedRelay(storage, 2, new Set(["ready"]), 12)).toBe("gone")
  expect(relayAtDeadline(storage, "ready", 13, "Expired")).toBeNull()
  expect(rows()[0]?.relayed_at).toBe(11)
})

test("a newly arrived sibling cannot be marked relayed without preparing its reply", () => {
  const { storage, add, rows } = fixture()

  add("ready", "answered", "Completed")
  add("sibling", "pending", null)
  expect(claimPreparedRelay(storage, 2, new Set(["ready"]), 11)).toBe("waiting")
  expect(relayAtDeadline(storage, "sibling", 12, "Expired")).toBe(2)
  expect(claimPreparedRelay(storage, 2, new Set(["ready"]), 13)).toBe("changed")
  expect(rows().every((row) => row.relayed_at === null)).toBe(true)
  expect(claimPreparedRelay(storage, 2, new Set(["ready", "sibling"]), 14)).toBe("claimed")
})
