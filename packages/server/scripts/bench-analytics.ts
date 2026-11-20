/**
 * The activity report's query, measured on the two stores it could live in: a local D1 database
 * inside workerd (the engine the deployed D1 runs, with the same row accounting) and the real
 * disposable PlanetScale branch behind `ANALYTICS_TEST_DATABASE_URL`.
 *
 *   ANALYTICS_TEST_DATABASE_URL=postgresql://… bun packages/server/scripts/bench-analytics.ts [turns]
 *
 * The rows are one synthetic account each, spread over 30 days at the same times of day, which is
 * the shape a month of real turns makes. Nothing is invented about the stores: D1's `rows_read` is
 * the number Cloudflare bills, and the PlanetScale leg runs the report's own SQL.
 */
import { SQL } from "bun"
import { Miniflare } from "miniflare"

import { ACTIVITY_SQL, activityParams, TURN_LEDGER_KEY_COLUMNS } from "../src/analytics/ledger"
import { postgresLedger } from "../src/analytics/postgres"

const TURNS = Number(process.argv[2] ?? 360_000)
const USERS = 120
const PEOPLE_PER_DAY = 24
const UTC_DAY = 86_400_000
const START = Date.UTC(2002, 0, 1)
const ROUNDS = 5
const url = process.env.ANALYTICS_TEST_DATABASE_URL?.trim()
const prefix = `bench_${crypto.randomUUID()}_`
const latencyUserId = `${prefix}latency`

if (!Number.isSafeInteger(TURNS) || TURNS <= 0) throw new Error("Specify a positive turn count.")

/** D1's published row prices, from https://developers.cloudflare.com/d1/platform/pricing/. */
const ROWS_READ_PER_MILLION = 0.001
const ROWS_WRITTEN_PER_MILLION = 1

interface Turn {
  userId: string
  botId: number
  turnId: number
  threadId: number
  at: number
  inputTokens: number
  outputTokens: number
}

/** Turns spread over 30 days: `TURNS / 30` a day, starting evenly through each day. */
function turns(): Turn[] {
  const out: Turn[] = []

  for (let day = 0; day < 30; day += 1) {
    const turnOffset = Math.floor((day * TURNS) / 30)
    const perDay = Math.floor(((day + 1) * TURNS) / 30) - turnOffset

    for (let index = 0; index < perDay; index += 1) {
      const userId = `${prefix}${(index * 7 + day) % USERS}`

      out.push({
        userId,
        botId: 1000 + ((index * 13 + day) % PEOPLE_PER_DAY),
        turnId: turnOffset + index + 1,
        threadId: (index % 5) + 1,
        at: START + day * UTC_DAY + Math.floor((index / perDay) * UTC_DAY),
        inputTokens: 900 + (index % 400),
        outputTokens: 120 + (index % 90),
      })
    }
  }

  return out
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b)

  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/** The same aggregate the report runs, in SQLite's dialect, for the D1 leg. */
const D1_ACTIVITY_SQL = `SELECT
    date(settled_at / 1000, 'unixepoch') AS day,
    user_id,
    count(*) AS turns,
    coalesce(sum(input_tokens), 0) AS input_tokens,
    coalesce(sum(output_tokens), 0) AS output_tokens
  FROM turn_ledger
  WHERE settled_at >= ?1 AND settled_at < ?2
  GROUP BY 1, 2
  ORDER BY 1, 2`

async function measureD1(rows: Turn[]) {
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: "bench-d1",
          compatibilityDate: "2026-11-04",
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                type: "esm",
                contents: "export default { fetch() { return new Response('ok') } }",
              },
            },
          },
          env: { DB: { type: "d1", id: "bench-ledger" } },
        },
      },
    ],
  })

  try {
    const db = await mf.getD1Database("DB")

    await db
      .prepare(
        `CREATE TABLE turn_ledger (
          bot_id INTEGER NOT NULL, turn_id INTEGER NOT NULL, user_id TEXT NOT NULL,
          thread_id INTEGER NOT NULL, started_at INTEGER NOT NULL, settled_at INTEGER NOT NULL,
          input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (${TURN_LEDGER_KEY_COLUMNS})
        )`,
      )
      .run()
    await db.prepare("CREATE INDEX turn_ledger_settled ON turn_ledger (settled_at)").run()
    await db
      .prepare("CREATE INDEX turn_ledger_user_settled ON turn_ledger (user_id, settled_at)")
      .run()

    await db
      .prepare(
        "CREATE TABLE usage_months (user_id TEXT, month TEXT, turns INTEGER, PRIMARY KEY (user_id, month))",
      )
      .run()
    await db.batch(
      Array.from({ length: USERS }, (_, index) =>
        db
          .prepare("INSERT INTO usage_months (user_id, month, turns) VALUES (?, ?, ?)")
          .bind(`${prefix}${index}`, "2002-01", 30),
      ),
    )

    const started = performance.now()
    let rowsWritten = 0

    for (let at = 0; at < rows.length; at += 500) {
      const chunk = rows.slice(at, at + 500)
      const values = chunk
        .map(
          (turn) =>
            `(${turn.botId}, ${turn.turnId}, '${turn.userId}', ${turn.threadId}, ${turn.at}, ${turn.at}, ${turn.inputTokens}, ${turn.outputTokens})`,
        )
        .join(", ")

      const written = await db
        .prepare(
          `INSERT INTO turn_ledger
            (bot_id, turn_id, user_id, thread_id, started_at, settled_at, input_tokens, output_tokens)
           VALUES ${values}`,
        )
        .run()

      rowsWritten += written.meta.rows_written ?? 0
    }

    const wrote = performance.now() - started
    const durations: number[] = []
    let rowsRead = 0
    let returned = 0

    for (let round = 0; round < ROUNDS; round += 1) {
      const before = performance.now()
      const result = await db
        .prepare(D1_ACTIVITY_SQL)
        .bind(START, START + 30 * UTC_DAY)
        .all<{ day: string }>()

      durations.push(performance.now() - before)
      rowsRead = result.meta.rows_read ?? 0
      returned = result.results.length
    }

    // The request path's own read, the one every turn makes (a user's month), timed alone and
    // then beside the report: D1 runs one query at a time per database, so the scan queues it.
    const admission = db.prepare("SELECT turns FROM usage_months WHERE user_id = ? AND month = ?")
    const alone: number[] = []
    const beside: number[] = []

    for (let index = 0; index < 40; index += 1) {
      const before = performance.now()

      await admission.bind(`${prefix}${index % USERS}`, "2002-01").all()
      alone.push(performance.now() - before)
    }

    const report = db.prepare(D1_ACTIVITY_SQL).bind(START, START + 30 * UTC_DAY)

    await Promise.all([
      report.all(),
      (async () => {
        for (let index = 0; index < 40; index += 1) {
          const before = performance.now()

          await admission.bind(`${prefix}${index % USERS}`, "2002-01").all()
          beside.push(performance.now() - before)
        }
      })(),
    ])

    return {
      writeMs: wrote,
      rowsWritten,
      readMs: median(durations),
      rowsRead,
      returned,
      requestAloneMs: median(alone),
      requestBesideMs: median(beside),
      requestLongestBesideMs: Math.max(...beside),
      costPerQuery: (rowsRead / 1_000_000) * ROWS_READ_PER_MILLION,
      costPerWrite: (rowsWritten / 1_000_000) * ROWS_WRITTEN_PER_MILLION,
    }
  } finally {
    await mf.dispose()
  }
}

/**
 * Fails the PlanetScale leg when the branch's primary key is not the one the bulk load's conflict
 * target names. Postgres refuses such an insert with "there is no unique or exclusion constraint
 * matching the ON CONFLICT specification" from inside a 500-row batch and says nothing about which
 * key the branch actually has, so the leg dies without numbers and without the reason.
 */
async function assertLedgerKey(sql: SQL) {
  const found = await sql.unsafe(
    `SELECT string_agg(k.column_name, ', ' ORDER BY k.ordinal_position) AS key
       FROM information_schema.table_constraints c
       JOIN information_schema.key_column_usage k
         ON k.constraint_name = c.constraint_name AND k.table_schema = c.table_schema
      WHERE c.table_name = 'turn_ledger' AND c.table_schema = current_schema()
        AND c.constraint_type = 'PRIMARY KEY'`,
  )
  const key = String(found[0]?.key ?? "")

  if (key !== TURN_LEDGER_KEY_COLUMNS) {
    throw new Error(
      `turn_ledger's primary key is (${key || "missing"}), but the bulk load's conflict target is (${TURN_LEDGER_KEY_COLUMNS}). Apply the analytics migrations to this branch, or fix TURN_LEDGER_KEY, before trusting these numbers.`,
    )
  }
}

async function measurePlanetScale(rows: Turn[]) {
  if (!url) return null

  const sql = new SQL({ url, max: 1 })
  const userIds = [
    ...Array.from({ length: USERS }, (_, index) => `${prefix}${index}`),
    latencyUserId,
  ]
  let wrote = false

  try {
    // A second benchmark would add rows to this run's report window.
    await sql`SELECT pg_advisory_lock(72700002::bigint)`
    await assertLedgerKey(sql)

    const started = performance.now()

    // Bulk load, which production never does: turns arrive one at a time. The runtime's own
    // append is timed separately below.
    wrote = true

    for (let at = 0; at < rows.length; at += 500) {
      const chunk = rows.slice(at, at + 500)
      const values = chunk.map(
        (turn) =>
          `(${turn.botId}, ${turn.turnId}, '${turn.userId}', ${turn.threadId}, ${turn.at}, ${turn.at}, ${turn.inputTokens}, ${turn.outputTokens})`,
      )

      await sql.unsafe(
        `INSERT INTO turn_ledger
          (bot_id, turn_id, user_id, thread_id, started_at, settled_at, input_tokens, output_tokens)
         VALUES ${values.join(", ")}
         ON CONFLICT (${TURN_LEDGER_KEY_COLUMNS}) DO NOTHING`,
      )
    }

    const loaded = performance.now() - started
    const store = postgresLedger(url)
    const durations: number[] = []
    let returned = 0

    for (let round = 0; round < ROUNDS; round += 1) {
      const before = performance.now()
      const result = await store.activity({ since: START, until: START + 30 * UTC_DAY })

      durations.push(performance.now() - before)
      returned = result.length
    }

    // The write the Worker makes on every turn: one append over HTTP, timed on its own rows.
    const appends: number[] = []

    for (let index = 0; index < 10; index += 1) {
      const before = performance.now()

      await store.saveTurn({
        userId: latencyUserId,
        botId: 9_999,
        threadId: 1,
        turnId: index + 1,
        startedAt: START - UTC_DAY,
        at: START - UTC_DAY,
        inputTokens: 1,
        outputTokens: 1,
      })
      appends.push(performance.now() - before)
    }

    const plan = await sql.unsafe(
      `EXPLAIN (ANALYZE, COSTS OFF) ${ACTIVITY_SQL}`,
      activityParams({ since: START, until: START + 30 * UTC_DAY }),
    )

    return {
      loaded,
      readMs: median(durations),
      appendMs: median(appends),
      returned,
      plan: plan
        .map((row: Record<string, string>) => Object.values(row)[0] ?? "")
        .filter(
          (line: string) =>
            line.includes("Scan") || line.includes("Aggregate") || line.includes("actual rows"),
        )
        .join("\n"),
    }
  } finally {
    try {
      if (wrote) {
        await sql`DELETE FROM turn_ledger WHERE user_id IN ${sql(userIds)}`
        await sql`DELETE FROM turn_ledger_day WHERE user_id IN ${sql(userIds)}`
      }
    } finally {
      await sql.close()
    }
  }
}

const data = turns()

console.log(`${TURNS.toLocaleString()} turns, up to ${USERS} accounts, 30 days\n`)

const d1 = await measureD1(data)

console.log("D1 (local workerd, the deployed engine):")
console.log(
  `  insert        ${d1.writeMs.toFixed(0)} ms, billed ${d1.rowsWritten.toLocaleString()} rows written (${(d1.rowsWritten / data.length).toFixed(1)} per turn) = $${d1.costPerWrite.toFixed(3)}`,
)
console.log(
  `  report query  ${d1.readMs.toFixed(1)} ms, ${d1.rowsRead.toLocaleString()} rows read = $${d1.costPerQuery.toFixed(5)}`,
)
console.log(`  reported      ${d1.returned} rows (days × people)`)
console.log(
  `  request path  ${d1.requestAloneMs.toFixed(1)} ms median alone, ${d1.requestBesideMs.toFixed(1)} ms median and ${d1.requestLongestBesideMs.toFixed(1)} ms max beside the report`,
)

const pscale = await measurePlanetScale(data)

if (pscale) {
  console.log("\nPlanetScale Postgres (PS-10 arm, ap-south, over HTTP):")
  console.log(`  bulk load     ${pscale.loaded.toFixed(0)} ms for the same rows (benchmark only)`)
  console.log(
    `  turn append   ${pscale.appendMs.toFixed(1)} ms, one row per turn, no per-row charge`,
  )
  console.log(
    `  report query  ${pscale.readMs.toFixed(1)} ms, $0 marginal (compute is the $8 flat)`,
  )
  console.log(`  reported      ${pscale.returned} rows (days × people)`)
  console.log(
    `  plan:\n${pscale.plan
      .split("\n")
      .map((line: string) => `    ${line}`)
      .join("\n")}`,
  )
} else {
  console.log("\nPlanetScale leg skipped: set ANALYTICS_TEST_DATABASE_URL to a disposable branch.")
}
