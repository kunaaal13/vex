import { afterAll, describe, expect, test } from "bun:test"

import { SQL } from "bun"

import { instanceActivity } from "./activity"
import { postgresLedger } from "./postgres"

/**
 * The ledger's real path, against a disposable branch: `ANALYTICS_TEST_DATABASE_URL` is the dev
 * branch's `postgresql://` URL from `pscale role create`. Without it these tests skip, so
 * `bun run check` needs no database; with it they prove the insert, the retry and the day
 * grouping against the branch. Each assertion scopes its data to this run's users.
 */
const url = process.env.ANALYTICS_TEST_DATABASE_URL?.trim()
const branch = url ? describe : describe.skip

/** Unique per run, so these rows are found again for cleanup and never touch a real account. */
const run = `ledger_test_${crypto.randomUUID()}`
const first = `${run}_a`
const second = `${run}_b`
const reused = `${run}_reused`
const other = `${run}_shared`
const boundary = `${run}_boundary`
const NOW = Date.UTC(2001, 0, 10, 12)

afterAll(async () => {
  if (!url) return

  const sql = new SQL({ url, max: 1 })

  try {
    const users = [first, second, reused, other, boundary]

    // Deleting ledger rows leaves the daily rollup as it is, so both are cleared.
    await sql`DELETE FROM turn_ledger WHERE user_id IN ${sql(users)}`
    await sql`DELETE FROM turn_ledger_day WHERE user_id IN ${sql(users)}`
  } finally {
    await sql.close()
  }
})

branch("the turn ledger on PlanetScale", () => {
  test("writes one immutable snapshot per turn, including after a retry", async () => {
    const store = postgresLedger(url ?? "")
    const turn = {
      userId: first,
      botId: 1,
      threadId: 1,
      turnId: 1,
      startedAt: NOW - 3_602_000,
      at: NOW - 3_600_000,
      inputTokens: 900,
      outputTokens: 120,
    }

    await store.saveTurn(turn)
    await store.saveTurn(turn)
    await store.saveTurn({
      userId: second,
      botId: 2,
      threadId: 4,
      turnId: 7,
      startedAt: NOW - 8_000,
      at: NOW - 6_000,
      inputTokens: 300,
      outputTokens: 60,
    })

    const report = await instanceActivity({}, { days: 7, now: NOW, store })

    expect(report.available).toBe(true)
    expect(report.people.filter(({ userId }) => userId === first || userId === second)).toEqual([
      { userId: first, turns: 1, inputTokens: 900, outputTokens: 120 },
      { userId: second, turns: 1, inputTokens: 300, outputTokens: 60 },
    ])
  })

  test("keeps identical IDs separate across accounts and after a bot ID is reused", async () => {
    const store = postgresLedger(url ?? "")
    const turn = {
      userId: reused,
      botId: 3,
      threadId: 1,
      turnId: 1,
      startedAt: NOW - 4_000,
      at: NOW - 3_000,
      inputTokens: 10,
      outputTokens: 1,
    }

    await store.saveTurn(turn)
    await store.saveTurn({ ...turn, userId: other })
    await store.saveTurn({ ...turn, startedAt: NOW - 2_000, at: NOW - 1_000 })

    const rows = await store.activity({ since: NOW - 3_000, until: NOW })

    expect(rows.filter(({ user_id }) => user_id === reused || user_id === other)).toEqual(
      expect.arrayContaining([
        { day: "2001-01-10", user_id: reused, turns: 2, input_tokens: 20, output_tokens: 2 },
        { day: "2001-01-10", user_id: other, turns: 1, input_tokens: 10, output_tokens: 1 },
      ]),
    )
  })

  test("groups days in UTC and leaves a window's edges half open", async () => {
    const store = postgresLedger(url ?? "")

    const since = Date.UTC(2001, 0, 9, 2, 30)
    const turn = {
      userId: boundary,
      botId: 2,
      threadId: 4,
      turnId: 8,
      startedAt: since - 1_000,
      at: since,
      inputTokens: 10,
      outputTokens: 1,
    }

    await store.saveTurn(turn)
    await store.saveTurn({ ...turn, turnId: 9, at: since - 1 })
    await store.saveTurn({ ...turn, turnId: 10, at: NOW })

    const rows = await store.activity({ since, until: NOW })

    expect(rows.filter(({ user_id }) => user_id === boundary)).toEqual([
      { day: "2001-01-09", user_id: boundary, turns: 1, input_tokens: 10, output_tokens: 1 },
    ])
  })
})
