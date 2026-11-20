import { describe, expect, test } from "bun:test"
import { readdir, readFile } from "node:fs/promises"

import { ACTIVITY_MAX_DAYS, instanceActivity } from "./activity"
import {
  type ActivityRow,
  activityParams,
  ACTIVITY_SQL,
  saveTurnParams,
  SAVE_TURN_SQL,
  dayOf,
  TURN_LEDGER_KEY_COLUMNS,
} from "./ledger"
import { analyticsStore, type AnalyticsStore, ledgerWriteFailures, recordTurn } from "./store"

const NOW = Date.UTC(2026, 10, 19, 6, 0, 0)
const DAY = 86_400_000

/** A store that keeps the first snapshot for each turn. */
type FakeRow = { userId: string; at: number; input: number; output: number }

function fakeStore(): AnalyticsStore & { rows: Map<string, FakeRow> } {
  const rows = new Map<string, FakeRow>()

  return {
    rows,
    async saveTurn(turn) {
      const key = `${turn.userId}:${turn.botId}:${turn.turnId}:${turn.startedAt}`

      if (rows.has(key)) return

      rows.set(key, {
        userId: turn.userId,
        at: turn.at,
        input: turn.inputTokens,
        output: turn.outputTokens,
      })
    },
    async activity({ since, until }) {
      const perDay = new Map<string, ActivityRow>()

      for (const turn of rows.values()) {
        if (turn.at < since || turn.at >= until) continue

        const day = dayOf(turn.at)
        const key = `${day}:${turn.userId}`
        const row = perDay.get(key) ?? {
          day,
          user_id: turn.userId,
          turns: 0,
          input_tokens: 0,
          output_tokens: 0,
        }

        row.turns += 1
        row.input_tokens += turn.input
        row.output_tokens += turn.output
        perDay.set(key, row)
      }

      return [...perDay.values()]
    },
  }
}

const turn = (over: Partial<Parameters<AnalyticsStore["saveTurn"]>[0]> = {}) => ({
  userId: "u_one",
  botId: 1,
  threadId: 1,
  turnId: 1,
  startedAt: NOW - 2000,
  at: NOW - 1000,
  inputTokens: 100,
  outputTokens: 10,
  ...over,
})

/** Turns refused the way a role whose grants were narrowed refuses them: reads work, inserts do not. */
function refusingStore(): AnalyticsStore {
  return {
    async saveTurn() {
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

    expect(report.configured).toBe(false)
    expect(report.available).toBe(false)
    expect(report.reason).toContain("ANALYTICS_DATABASE_URL")
    expect(report.days).toEqual([])
    expect(report.people).toEqual([])
    expect(report.until).toBe(NOW)
    expect(report.since).toBe(NOW - 7 * DAY)
  })

  test("sums a day across people and orders both by what the report reads", async () => {
    const store = fakeStore()

    await store.saveTurn(turn({ turnId: 1, at: NOW - 2 * DAY }))
    await store.saveTurn(turn({ turnId: 2, at: NOW - DAY }))
    await store.saveTurn(turn({ userId: "u_two", botId: 2, turnId: 1, at: NOW - 1000 }))

    const report = await instanceActivity({}, { days: 7, now: NOW, store })

    expect(report.available).toBe(true)
    expect(report.days.map((day) => day.day)).toEqual([
      dayOf(NOW - 2 * DAY),
      dayOf(NOW - DAY),
      dayOf(NOW),
    ])
    expect(report.days.at(-1)).toMatchObject({ turns: 1, inputTokens: 100, outputTokens: 10 })
    expect(report.people).toEqual([
      { userId: "u_one", turns: 2, inputTokens: 200, outputTokens: 20 },
      { userId: "u_two", turns: 1, inputTokens: 100, outputTokens: 10 },
    ])
  })

  test("two accounts' first turns are two rows, each attributed to its own person", async () => {
    const store = fakeStore()

    // `bots.id` and `turns.id` are primary keys inside one account's own UserHub, so this is the
    // ordinary shape of an instance's first day, not a collision nobody reaches.
    await store.saveTurn(turn({ userId: "u_one", botId: 1, turnId: 1, inputTokens: 100 }))
    await store.saveTurn(turn({ userId: "u_two", botId: 1, turnId: 1, inputTokens: 900 }))
    await store.saveTurn(turn({ userId: "u_one", botId: 1, turnId: 1, inputTokens: 100 }))

    const report = await instanceActivity({}, { days: 7, now: NOW, store })

    expect(report.people).toEqual([
      { userId: "u_one", turns: 1, inputTokens: 100, outputTokens: 10 },
      { userId: "u_two", turns: 1, inputTokens: 900, outputTokens: 10 },
    ])
  })

  test("leaves turns outside the window out of the report", async () => {
    const store = fakeStore()

    await store.saveTurn(turn({ turnId: 1, at: NOW - 8 * DAY }))
    await store.saveTurn(turn({ turnId: 2, at: NOW - DAY }))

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

  test("an empty report names the refusals this isolate saw, not an idle instance", async () => {
    const quiet: AnalyticsStore = {
      async saveTurn() {},
      async activity() {
        return []
      },
    }

    await recordRefusal(refusingStore())

    const report = await instanceActivity({}, { days: 7, now: NOW, store: quiet })

    expect(report.available).toBe(true)
    expect(report.days).toEqual([])
    // Only the isolate that saw the refusal can report it; every other isolate answers zero.
    expect(report.dropped).toBe(ledgerWriteFailures())
    expect(report.dropped).toBeGreaterThan(0)
    expect(report.reason).toContain("ledger writes have failed")
    expect(report.reason).toContain("isolate answering this report")
  })

  test("reports an unreachable ledger without returning its connection details", async () => {
    const failing: AnalyticsStore = {
      async saveTurn() {},
      async activity() {
        throw new Error("connection refused for standin-host.psdb.cloud")
      },
    }

    const report = await instanceActivity({}, { days: 7, now: NOW, store: failing })

    expect(report.configured).toBe(true)
    expect(report.available).toBe(false)
    expect(report.reason).toBe("The activity ledger could not be read.")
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

  test("a second report of one turn leaves its original snapshot in place", () => {
    expect(SAVE_TURN_SQL).toContain("ON CONFLICT (user_id, bot_id, turn_id, started_at) DO NOTHING")
  })

  test("binds one turn's values in the order the insert names its columns", () => {
    expect(
      saveTurnParams(
        turn({
          botId: 4,
          turnId: 9,
          threadId: 2,
          startedAt: 3,
          at: 5,
          inputTokens: 6,
          outputTokens: 7,
        }),
      ),
    ).toEqual(["u_one", 4, 9, 2, 3, 5, 6, 7])
    expect(SAVE_TURN_SQL).toContain(
      "(user_id, bot_id, turn_id, thread_id, started_at, settled_at, input_tokens, output_tokens)",
    )
  })

  test("the report reads whole days from the rollup and scans only the partial edge days", () => {
    const midnight = Date.UTC(2026, 10, 12)

    expect(activityParams({ since: midnight - 7 * DAY + 5, until: midnight + 5 })).toEqual([
      midnight - 7 * DAY + 5,
      midnight + 5,
      midnight - 6 * DAY,
      midnight,
    ])
    // A window on midnights has no partial day to scan.
    expect(activityParams({ since: midnight - 7 * DAY, until: midnight })).toEqual([
      midnight - 7 * DAY,
      midnight,
      midnight - 7 * DAY,
      midnight,
    ])
    // Inside one day there is no whole day, so the ledger answers the whole window.
    expect(activityParams({ since: midnight + 1, until: midnight + 9 })).toEqual([
      midnight + 1,
      midnight + 9,
      midnight + 9,
      midnight + 9,
    ])
    expect(ACTIVITY_SQL).toContain("FROM turn_ledger_day")
    expect(ACTIVITY_SQL).toContain(
      "(settled_at >= $1 AND settled_at < $3) OR (settled_at >= $4 AND settled_at < $2)",
    )
  })

  test("the shipped migrations move the ledger's key onto the account", async () => {
    const dir = new URL("../../analytics/migrations/", import.meta.url)
    const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).toSorted()
    const shipped = await Promise.all(files.map((name) => readFile(new URL(name, dir), "utf8")))
    const accountKey = shipped.filter((sql) =>
      sql.includes("PRIMARY KEY (user_id, bot_id, turn_id)"),
    )

    // 0001 has run on the deployed branch, so the key moves in a later migration, not in it.
    expect(shipped[0]).toContain("PRIMARY KEY (bot_id, turn_id)")
    expect(accountKey).toHaveLength(1)
    expect(accountKey[0]).toContain("DROP CONSTRAINT turn_ledger_pkey")
  })

  test("the benchmark's bulk load writes the key the migrations build", async () => {
    const dir = new URL("../../analytics/migrations/", import.meta.url)
    const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).toSorted()
    const shipped = await Promise.all(files.map((name) => readFile(new URL(name, dir), "utf8")))
    // The daily rollup has its own key; only statements on the ledger itself build the ledger's.
    const built = shipped
      .flatMap((sql) => sql.split("--> statement-breakpoint"))
      .flatMap((statement) =>
        statement.includes("turn_ledger_day")
          ? []
          : [...statement.matchAll(/PRIMARY KEY \(([^)]+)\)/g)].map((match) => match[1]),
      )

    // The last migration to name a key is the one the branch has.
    expect(built.at(-1) ?? "").toBe(TURN_LEDGER_KEY_COLUMNS)

    const bench = await readFile(
      new URL("../../scripts/bench-analytics.ts", import.meta.url),
      "utf8",
    )
    const table = bench.slice(
      bench.indexOf("CREATE TABLE turn_ledger"),
      bench.indexOf("CREATE TABLE usage_months"),
    )
    const mirror = /PRIMARY KEY \(([^)]+)\)/.exec(table)?.[1]
    const load = /ON CONFLICT \(([^)]+)\)/.exec(bench)?.[1]

    // The D1 mirror's table and the PlanetScale load's conflict target both read the constant, so
    // neither can sit on a copy of the key that a later migration leaves behind: Postgres refuses a
    // conflict target the branch does not have, which is how the benchmark's other half died.
    expect(mirror).toBe("${TURN_LEDGER_KEY_COLUMNS}")
    expect(load).toBe("${TURN_LEDGER_KEY_COLUMNS}")
    expect(bench).not.toContain("(bot_id, turn_id)")
  })
})
