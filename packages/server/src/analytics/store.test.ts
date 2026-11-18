import { describe, expect, test } from "bun:test"

import { ACTIVITY_MAX_DAYS, instanceActivity } from "./activity"
import { type ActivityRow, appendTurnParams, APPEND_TURN_SQL } from "./ledger"
import { analyticsStore, type AnalyticsStore, ledgerWriteFailures, recordTurn } from "./store"

const NOW = Date.UTC(2026, 10, 19, 6, 0, 0)
const DAY = 86_400_000

/** A store that keeps turns the way the ledger does: one row per bot and turn, tokens added. */
type FakeRow = { at: number; input: number; output: number }

function fakeStore(): AnalyticsStore & { rows: Map<string, Map<string, FakeRow>> } {
  const rows = new Map<string, Map<string, FakeRow>>()

  return {
    rows,
    async appendTurn(turn) {
      const day = new Date(turn.at).toISOString().slice(0, 10)
      const key = `${turn.botId}:${turn.turnId}`
      const row = rows.get(day) ?? new Map()
      const existing = row.get(key)

      row.set(key, {
        at: turn.at,
        input: (existing?.input ?? 0) + turn.inputTokens,
        output: (existing?.output ?? 0) + turn.outputTokens,
      })
      rows.set(day, row)
    },
    async activity({ since, until }) {
      const out: ActivityRow[] = []
      const perDay = new Map<string, Map<string, ActivityRow>>()

      for (const [day, turns] of rows) {
        for (const [key, turn] of turns) {
          if (turn.at < since || turn.at >= until) continue

          const byUser = perDay.get(day) ?? new Map<string, ActivityRow>()
          const userId = key.startsWith("1:") ? "u_one" : "u_two"
          const row = byUser.get(userId) ?? {
            day,
            user_id: userId,
            turns: 0,
            input_tokens: 0,
            output_tokens: 0,
          }

          row.turns += 1
          row.input_tokens += turn.input
          row.output_tokens += turn.output
          byUser.set(userId, row)
          perDay.set(day, byUser)
        }
      }

      for (const byUser of perDay.values()) out.push(...byUser.values())

      return out
    },
  }
}

const turn = (over: Partial<Parameters<AnalyticsStore["appendTurn"]>[0]> = {}) => ({
  userId: "u_one",
  botId: 1,
  threadId: 1,
  turnId: 1,
  at: NOW - 1000,
  inputTokens: 100,
  outputTokens: 10,
  ...over,
})

/** Turns refused the way a role whose grants were narrowed refuses them: reads work, inserts do not. */
function refusingStore(): AnalyticsStore {
  return {
    async appendTurn() {
      throw new TypeError("password authentication failed for standin-host.psdb.cloud")
    },
    async activity() {
      return []
    },
  }
}

/** Records a turn against a store, capturing the log line instead of printing it. */
async function recordRefusal(store: AnalyticsStore): Promise<unknown[][]> {
  const logged: unknown[][] = []
  const original = console.error

  console.error = (...args: unknown[]) => void logged.push(args)

  try {
    await recordTurn({}, turn(), store)
  } finally {
    console.error = original
  }

  return logged
}

describe("instanceActivity", () => {
  test("says the ledger is off when no URL is configured", async () => {
    const report = await instanceActivity({}, { days: 7, now: NOW })

    expect(report.available).toBe(false)
    expect(report.reason).toContain("ANALYTICS_DATABASE_URL")
    expect(report.days).toEqual([])
    expect(report.people).toEqual([])
    expect(report.until).toBe(NOW)
    expect(report.since).toBe(NOW - 7 * DAY)
  })

  test("sums a day across people and orders both by what the report reads", async () => {
    const store = fakeStore()

    await store.appendTurn(turn({ turnId: 1, at: NOW - 2 * DAY }))
    await store.appendTurn(turn({ turnId: 2, at: NOW - DAY }))
    await store.appendTurn(turn({ userId: "u_two", botId: 2, turnId: 1, at: NOW - 1000 }))

    const report = await instanceActivity({}, { days: 7, now: NOW, store })

    expect(report.available).toBe(true)
    expect(report.days.map((day) => day.day)).toEqual([
      new Date(NOW - 2 * DAY).toISOString().slice(0, 10),
      new Date(NOW - DAY).toISOString().slice(0, 10),
      new Date(NOW).toISOString().slice(0, 10),
    ])
    expect(report.days.at(-1)).toMatchObject({ turns: 1, inputTokens: 100, outputTokens: 10 })
    expect(report.people).toEqual([
      { userId: "u_one", turns: 2, inputTokens: 200, outputTokens: 20 },
      { userId: "u_two", turns: 1, inputTokens: 100, outputTokens: 10 },
    ])
  })

  test("leaves turns outside the window out of the report", async () => {
    const store = fakeStore()

    await store.appendTurn(turn({ turnId: 1, at: NOW - 8 * DAY }))
    await store.appendTurn(turn({ turnId: 2, at: NOW - DAY }))

    const report = await instanceActivity({}, { days: 7, now: NOW, store })

    expect(report.days).toHaveLength(1)
    expect(report.people.reduce((turns, person) => turns + person.turns, 0)).toBe(1)
  })

  test("clamps the window to the days the ledger answers", async () => {
    const store = fakeStore()

    expect((await instanceActivity({}, { days: 0, now: NOW, store })).since).toBe(NOW - DAY)
    expect((await instanceActivity({}, { days: 4000, now: NOW, store })).since).toBe(
      NOW - ACTIVITY_MAX_DAYS * DAY,
    )
  })

  test("an empty report says writes have been failing instead of reading as an idle instance", async () => {
    const quiet: AnalyticsStore = {
      async appendTurn() {},
      async activity() {
        return []
      },
    }

    await recordRefusal(refusingStore())

    const report = await instanceActivity({}, { days: 7, now: NOW, store: quiet })

    expect(report.available).toBe(true)
    expect(report.days).toEqual([])
    expect(report.dropped).toBe(ledgerWriteFailures())
    expect(report.dropped).toBeGreaterThan(0)
    expect(report.reason).toContain("ledger writes have failed")
  })

  test("reports an unreachable ledger as an answer, not a thrown turn", async () => {
    const failing: AnalyticsStore = {
      async appendTurn() {},
      async activity() {
        throw new Error("connection refused")
      },
    }

    const report = await instanceActivity({}, { days: 7, now: NOW, store: failing })

    expect(report.available).toBe(false)
    expect(report.reason).toContain("connection refused")
  })
})

describe("the ledger's seam", () => {
  test("no URL means no store, and recording a turn does nothing", async () => {
    expect(analyticsStore({})).toBeNull()
    expect(analyticsStore({ ANALYTICS_DATABASE_URL: "  " })).toBeNull()
    expect(analyticsStore({ ANALYTICS_DATABASE_URL: "postgresql://u:p@h:5432/db" })).not.toBeNull()
    const recorded = recordTurn({}, turn())

    expect(recorded).toBeInstanceOf(Promise)
    await recorded
  })

  test("a refused write is counted and logged by class, without the driver's message", async () => {
    const before = ledgerWriteFailures()
    const logged = await recordRefusal(refusingStore())

    expect(ledgerWriteFailures()).toBe(before + 1)
    expect(logged).toEqual([["ledger write failed", "TypeError"]])
  })

  test("a second report of one turn adds to its row instead of writing another", () => {
    expect(APPEND_TURN_SQL).toContain("ON CONFLICT (bot_id, turn_id) DO UPDATE")
    expect(APPEND_TURN_SQL).toContain("turn_ledger.input_tokens + EXCLUDED.input_tokens")
  })

  test("binds one turn's values in the order the insert names its columns", () => {
    expect(
      appendTurnParams(
        turn({ botId: 4, turnId: 9, threadId: 2, at: 5, inputTokens: 6, outputTokens: 7 }),
      ),
    ).toEqual([4, 9, "u_one", 2, 5, 6, 7])
    expect(APPEND_TURN_SQL).toContain(
      "(bot_id, turn_id, user_id, thread_id, settled_at, input_tokens, output_tokens)",
    )
  })
})
