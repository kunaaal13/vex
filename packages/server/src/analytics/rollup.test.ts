import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { readdir, readFile } from "node:fs/promises"

import { SQL } from "bun"

import { ACTIVITY_SQL, ActivityRow, activityParams, SAVE_TURN_SQL, saveTurnParams } from "./ledger"

/**
 * The daily rollup against a real Postgres: `ANALYTICS_TEST_POSTGRES_URL` is a superuser URL on any
 * disposable server (`docker run -e POSTGRES_PASSWORD=pw -p 5432:5432 postgres:16`). Each run makes
 * its own database, applies the shipped migrations to it, and drops it. Without the URL these skip.
 */
const url = process.env.ANALYTICS_TEST_POSTGRES_URL?.trim()
const server = url ? describe : describe.skip
const DAY = 86_400_000
const START = Date.UTC(2026, 10, 1)
const database = `ledger_rollup_${crypto.randomUUID().replaceAll("-", "")}`

/** The report as it read before the rollup: every turn in the window, grouped. */
const WHOLE_SCAN_SQL = `SELECT
    to_char(to_timestamp(settled_at / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
    user_id,
    count(*)::bigint AS turns,
    coalesce(sum(input_tokens), 0)::bigint AS input_tokens,
    coalesce(sum(output_tokens), 0)::bigint AS output_tokens
  FROM turn_ledger
  WHERE settled_at >= $1 AND settled_at < $2
  GROUP BY 1, 2
  ORDER BY 1, 2`

let admin: SQL | undefined
let sql: SQL | undefined

async function migrations(): Promise<{ file: string; statements: string[] }[]> {
  const dir = new URL("../../analytics/migrations/", import.meta.url)
  const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).toSorted()

  return Promise.all(
    files.map(async (file) => ({
      file,
      statements: (await readFile(new URL(file, dir), "utf8"))
        .split("--> statement-breakpoint")
        .map((statement) => statement.trim())
        .filter((statement) => statement !== ""),
    })),
  )
}

/** Applies one migration the way `scripts/analytics-migrate.ts` does: all of it in one transaction. */
async function migrate(db: SQL, statements: string[]): Promise<void> {
  await db.begin(async (tx) => {
    for (const statement of statements) await tx.unsafe(statement)
  })
}

async function report(db: SQL, query: string, params: number[]): Promise<ActivityRow[]> {
  const rows = ActivityRow.array().parse(await db.unsafe(query, params))

  return rows.toSorted((a, b) => `${a.day}:${a.user_id}`.localeCompare(`${b.day}:${b.user_id}`))
}

/** A deterministic spread of turns over three weeks, some on exact UTC midnights. */
function turns(count: number, seed: number) {
  let state = seed

  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648

    return state
  }

  return Array.from({ length: count }, (_, index) => {
    const at = index % 7 === 0 ? START + (next() % 21) * DAY : START + (next() % (21 * DAY))

    return {
      userId: `u_${next() % 3}`,
      botId: (next() % 4) + 1,
      threadId: 1,
      turnId: seed * 10_000 + index,
      startedAt: at - 1_000,
      at,
      inputTokens: next() % 1_000,
      outputTokens: next() % 100,
    }
  })
}

beforeAll(async () => {
  if (!url) return

  admin = new SQL({ url, max: 1 })
  await admin.unsafe(`CREATE DATABASE ${database}`)

  const target = new URL(url)

  target.pathname = `/${database}`
  sql = new SQL({ url: target.toString(), max: 1 })
})

afterAll(async () => {
  await sql?.close()

  if (!admin) return

  await admin.unsafe(`DROP DATABASE IF EXISTS ${database}`)
  await admin.close()
})

server("the turn_ledger_day rollup on Postgres", () => {
  test("the migration backfills the ledger's existing turns", async () => {
    if (!sql) throw new Error("no database")

    const shipped = await migrations()
    const rollup = shipped.findIndex(({ file }) => file.includes("turn_ledger_day"))

    expect(rollup).toBeGreaterThan(0)

    for (const { statements } of shipped.slice(0, rollup)) await migrate(sql, statements)

    for (const turn of turns(400, 1)) await sql.unsafe(SAVE_TURN_SQL, saveTurnParams(turn))

    for (const { statements } of shipped.slice(rollup)) await migrate(sql, statements)

    const whole = [START, START + 21 * DAY, START, START + 21 * DAY]

    expect(await report(sql, ACTIVITY_SQL, whole)).toEqual(
      await report(sql, WHOLE_SCAN_SQL, [START, START + 21 * DAY]),
    )
  })

  test("later writes, retries included, keep the report equal to a whole-window scan", async () => {
    if (!sql) throw new Error("no database")

    for (const turn of turns(400, 2)) {
      await sql.unsafe(SAVE_TURN_SQL, saveTurnParams(turn))
      // The same closure reported twice adds nothing.
      await sql.unsafe(SAVE_TURN_SQL, saveTurnParams({ ...turn, inputTokens: 5 }))
    }

    const windows = [
      { since: START, until: START + 21 * DAY },
      { since: START + 3 * DAY + 3_600_000, until: START + 10 * DAY + 3_600_000 },
      { since: START + 3 * DAY - 1, until: START + 17 * DAY + 1 },
      { since: START + 5 * DAY + 60_000, until: START + 5 * DAY + 7_200_000 },
      { since: START + 20 * DAY + 1, until: START + 21 * DAY + 1 },
    ]

    for (const window of windows) {
      expect(await report(sql, ACTIVITY_SQL, activityParams(window))).toEqual(
        await report(sql, WHOLE_SCAN_SQL, [window.since, window.until]),
      )
    }
  })

  test("pruning ledger rows leaves whole days in the rollup", async () => {
    if (!sql) throw new Error("no database")

    const window = { since: START, until: START + 21 * DAY }
    const before = await report(sql, ACTIVITY_SQL, activityParams(window))

    await sql.unsafe("DELETE FROM turn_ledger WHERE settled_at < $1", [START + 21 * DAY])

    expect(await report(sql, ACTIVITY_SQL, activityParams(window))).toEqual(before)
  })
})
