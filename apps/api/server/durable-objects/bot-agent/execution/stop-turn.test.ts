import { afterEach, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { stopRunningTurn } from "./stop-turn"

const cleanup: (() => void)[] = []
const turn = { botId: 7, turnId: 2, userId: "test-user", cli: "runner" } as const

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function fixture() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  for (const [index, turnId] of [2, 2, 3].entries()) {
    storage.sql.exec(
      "INSERT INTO cards (id, thread_id, turn_id, action, detail, state, opened_seq) VALUES (?, 1, ?, 'example', '', 'open', ?)",
      `card-${index}`,
      turnId,
      index + 1,
    )
  }

  return storage
}

test("a card expiration failure does not skip the other card or the runner cancellation", async () => {
  const storage = fixture()
  const expired: string[] = []
  const stops: string[][] = []

  await stopRunningTurn(storage, turn, {
    expireCard: (cardId) => {
      expired.push(cardId)

      if (cardId === "card-0") throw new Error("notification unavailable")
    },
    stopCli: async (...args) => {
      stops.push(args)
    },
  })

  expect(expired.toSorted()).toEqual(["card-0", "card-1"])
  expect(stops).toEqual([["runner", "test-user", "7:2"]])
})

test("a card lookup failure does not hide the sandbox cancellation failure", async () => {
  const storage = fixture()
  const unavailable = new Error("sandbox unavailable")
  const stops: string[][] = []

  storage.sql.exec("DROP TABLE cards")

  const failure = await stopRunningTurn(
    storage,
    { ...turn, cli: "sandbox" },
    {
      expireCard: () => {
        throw new Error("no card should be loaded")
      },
      stopCli: async (...args) => {
        stops.push(args)

        throw unavailable
      },
    },
  ).catch((error: unknown) => error)

  expect(failure).toBe(unavailable)
  expect(stops).toEqual([["sandbox", "test-user", "7:2"]])
})
