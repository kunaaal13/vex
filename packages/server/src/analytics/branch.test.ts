import { afterAll, describe, expect, test } from "bun:test"

import { SQL } from "bun"

import { instanceActivity } from "./activity"
import { postgresLedger } from "./postgres"

/**
 * The ledger's real path, against a PlanetScale branch: `ANALYTICS_DATABASE_URL` is the dev
 * branch's `postgresql://` URL from `pscale role create`. Without it these tests skip, so
 * `bun run check` needs no database; with it they prove the insert, the retry and the day
 * grouping against the branch the Worker talks to. The window is January 2001, where no real turn
 * exists, so the report holds only what this file writes.
 */
const url = process.env.ANALYTICS_DATABASE_URL?.trim()
const branch = url ? describe : describe.skip

/** Unique per run, so these rows are found again for cleanup and never touch a real account. */
const run = `ledger_test_${crypto.randomUUID().slice(0, 8)}`
const first = `${run}_a`
const second = `${run}_b`
const NOW = Date.UTC(2001, 0, 10, 12)

afterAll(async () => {
  if (!url) return

  const sql = new SQL({ url, max: 1 })

  await sql`DELETE FROM turn_ledger WHERE user_id IN (${first}, ${second})`
  await sql.close()
})

branch("the turn ledger on PlanetScale", () => {
  test("writes one row per turn, adding a second report of the same turn", async () => {
    const store = postgresLedger(url ?? "")

    await store.appendTurn({
      userId: first,
      botId: 1,
      threadId: 1,
      turnId: 1,
      at: NOW - 3_600_000,
      inputTokens: 900,
      outputTokens: 120,
    })
    await store.appendTurn({
      userId: first,
      botId: 1,
      threadId: 1,
      turnId: 1,
      at: NOW - 3_600_000,
      inputTokens: 100,
      outputTokens: 20,
    })
    await store.appendTurn({
      userId: second,
      botId: 2,
      threadId: 4,
      turnId: 7,
      at: NOW - 6_000,
      inputTokens: 300,
      outputTokens: 60,
    })

    const report = await instanceActivity({}, { days: 7, now: NOW, store })

    expect(report.available).toBe(true)
    expect(report.people).toEqual(
      expect.arrayContaining([
        { userId: first, turns: 1, inputTokens: 1000, outputTokens: 140 },
        { userId: second, turns: 1, inputTokens: 300, outputTokens: 60 },
      ]),
    )
    expect(report.people.reduce((turns, person) => turns + person.turns, 0)).toBe(2)
  })

  test("keeps two accounts' identical bot and turn ids in two rows", async () => {
    const store = postgresLedger(url ?? "")

    for (const userId of [first, second]) {
      await store.appendTurn({
        userId,
        botId: 3,
        threadId: 1,
        turnId: 1,
        at: NOW - 3_600_000,
        inputTokens: 10,
        outputTokens: 1,
      })
    }

    // The key is the account's own: both accounts' first turn of bot 3 is (bot 3, turn 1).
    const sql = new SQL({ url: url ?? "", max: 1 })
    const keys = await sql`
      SELECT user_id FROM turn_ledger
      WHERE bot_id = 3 AND turn_id = 1 AND user_id IN (${first}, ${second})`

    await sql.close()

    expect(keys.map((row: { user_id: string }) => row.user_id).toSorted()).toEqual([first, second])
  })

  test("groups days in UTC and leaves a window's edges half open", async () => {
    const store = postgresLedger(url ?? "")

    // 02:30 UTC counts on the 9th; the same instant's previous hour would be on the 8th.
    await store.appendTurn({
      userId: second,
      botId: 2,
      threadId: 4,
      turnId: 8,
      at: Date.UTC(2001, 0, 9, 2, 30),
      inputTokens: 10,
      outputTokens: 1,
    })

    const report = await instanceActivity({}, { days: 7, now: NOW, store })

    expect(report.days.map((day) => day.day)).toEqual(["2001-01-09", "2001-01-10"])
    expect(report.days[0]?.turns).toBe(1)
  })
})
