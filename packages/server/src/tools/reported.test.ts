import { afterEach, expect, test } from "bun:test"

import { reportedSection } from "@vex/core/tools/reported"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/database/durable-migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { runBuiltin } from "./builtin-tools"
import { USER_AUTHOR } from "./memory-history"
import { findReported, markReported, recentReported, REPORTED_LIMIT } from "./reported-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  return storage
}

test("a reported finding is found again and listed for the next run", async () => {
  const storage = setup()

  await runBuiltin(
    storage,
    "mark_reported",
    { key: "cloudflare/agents@0.31", summary: "Told the user about the breaking changes" },
    Date.UTC(2026, 10, 11),
    USER_AUTHOR,
  )

  const check = await runBuiltin(
    storage,
    "was_reported",
    { keys: ["cloudflare/agents@0.31", "cloudflare/agents@0.32"] },
    0,
    USER_AUTHOR,
  )

  expect(check.output).toContain("cloudflare/agents@0.31: reported 2026-11-11")
  expect(check.output).not.toContain("0.32")
  expect(reportedSection(recentReported(storage))).toContain("[Already reported to the user")
})

test("nothing reported yet says so, and the store keeps only the newest", async () => {
  const storage = setup()
  const check = await runBuiltin(storage, "was_reported", { keys: ["x"] }, 0, USER_AUTHOR)

  expect(check.output).toBe("None of these were reported.")
  expect(reportedSection([])).toBe("")

  for (let index = 0; index <= REPORTED_LIMIT; index++)
    markReported(storage, `k${index}`, "s", index)

  expect(findReported(storage, ["k0"])).toEqual([])
  expect(recentReported(storage, 1)[0]?.key).toBe(`k${REPORTED_LIMIT}`)
})
