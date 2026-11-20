import { z } from "zod"

import { D1_WARNING_BYTES, readD1Capacity } from "../database/d1-capacity"
import { monthOf } from "./monthly-turns"

const ROWS_PER_BATCH = 500
const BATCHES_PER_RUN = 60

const usageRow = z.object({
  subject: z.string().regex(/^[a-f0-9]{32}$/),
  turns: z.int().nonnegative(),
  input_tokens: z.int().nonnegative(),
  output_tokens: z.int().nonnegative(),
})

const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const archiveId = z.string().regex(/^[a-f0-9]{32}$/)
const archiveBinding = z.templateLiteral(["USAGE_HISTORY_D1_", z.string().regex(/^[A-Z0-9_]+$/)])
const pendingBatch = z.object({
  id: archiveId,
  month: monthKey,
  archive_id: archiveId,
  last_user_id: z.string(),
  user_ids: z.string().optional(),
})

type PendingBatch = z.infer<typeof pendingBatch>

/** History databases in order of use. Existing batch assignments outlive deployment changes. */
export interface UsageArchiveEnv {
  USAGE_HISTORY_SHARDS?: string
  [binding: `USAGE_HISTORY_D1_${string}`]: D1Database | undefined
}

const jsonRows = `
  SELECT value ->> '$.subject' AS subject, value ->> '$.turns' AS turns,
    value ->> '$.input_tokens' AS input_tokens, value ->> '$.output_tokens' AS output_tokens
  FROM json_each(?2)
`

/** Moves closed usage rows in bounded batches, reserving each batch before its copy. */
export async function archiveMonthlyUsage(
  source: D1Database,
  env: UsageArchiveEnv,
  now: number,
  warningBytes = D1_WARNING_BYTES,
  accountSource?: { core: D1Database; binding: string },
): Promise<number> {
  if (!env.USAGE_HISTORY_SHARDS) return 0

  const bindings = env.USAGE_HISTORY_SHARDS.split(",")

  if (new Set(bindings).size !== bindings.length)
    throw new Error("Duplicate usage archive binding.")

  const archives = await Promise.all(
    bindings.map(async (name) => {
      const binding = archiveBinding.parse(name)
      const database = env[binding]

      if (!database) throw new Error(`Missing usage archive binding: ${binding}.`)

      const result = await database
        .prepare(`SELECT id FROM usage_archive_identity WHERE singleton = 1 AND NOT EXISTS (
          SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'usage_months'
        )`)
        .all<{ id: string }>()
      const id = archiveId.parse(result.results[0]?.id)
      const bytes = z.int().nonnegative().parse(result.meta.size_after)

      console.info("d1.usage_history.capacity", { binding, bytes, warningBytes })

      return { database, id, bytes }
    }),
  )

  if (new Set(archives.map(({ id }) => id)).size !== archives.length) {
    throw new Error("Usage archive bindings must refer to distinct databases.")
  }

  const date = new Date(now)
  const oldestLiveMonth = monthOf(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1))
  let moved = 0

  for (let batch = 0; batch < BATCHES_PER_RUN; batch++) {
    let pending = await source
      .prepare("SELECT * FROM usage_archive_pending WHERE singleton = 1")
      .first<PendingBatch>()

    if (!pending && accountSource) {
      pending = await reserveAccountBatch(
        source,
        accountSource,
        oldestLiveMonth,
        archives,
        warningBytes,
      )
    }

    if (!pending && !accountSource) {
      const oldest = await source
        .prepare(`SELECT month FROM usage_months AS usage WHERE month < ?
          AND NOT EXISTS (SELECT 1 FROM account_usage_routes WHERE user_id = usage.user_id)
          AND NOT EXISTS (SELECT 1 FROM account_usage_routes WHERE phase != 'active')
          AND NOT EXISTS (SELECT 1 FROM account_usage_adjustments
            WHERE transfer_id IS NULL AND at >= unixepoch(usage.month || '-01') * 1000
              AND at < unixepoch(usage.month || '-01', '+1 month') * 1000)
          ORDER BY month LIMIT 1`)
        .bind(oldestLiveMonth)
        .first<{ month: string }>()

      if (!oldest) break

      const month = monthKey.parse(oldest.month)
      const candidate = archives.find(({ bytes }) => bytes < warningBytes)

      if (!candidate) throw new Error("No usage archive has capacity for a new batch.")

      const [, , , reserved] = await source.batch<PendingBatch>([
        source
          .prepare(`INSERT INTO usage_archive_pending (singleton, id, month, archive_id, last_user_id)
          SELECT 1, lower(hex(randomblob(16))), ?1, ?2, MAX(user_id) FROM (
            SELECT user_id FROM usage_months AS usage WHERE month = ?1
              AND NOT EXISTS (SELECT 1 FROM account_usage_routes WHERE user_id = usage.user_id)
              AND NOT EXISTS (SELECT 1 FROM account_usage_routes WHERE phase != 'active')
              AND NOT EXISTS (SELECT 1 FROM account_usage_adjustments
                WHERE transfer_id IS NULL AND at >= unixepoch(?1 || '-01') * 1000
                  AND at < unixepoch(?1 || '-01', '+1 month') * 1000)
            ORDER BY user_id LIMIT ?3
          ) HAVING COUNT(*) > 0 ON CONFLICT (singleton) DO NOTHING`)
          .bind(month, candidate.id, ROWS_PER_BATCH),
        source.prepare(`INSERT INTO archived_usage_months (month)
          SELECT month FROM usage_archive_pending WHERE singleton = 1 ON CONFLICT DO NOTHING`),
        source.prepare(`INSERT INTO usage_archive_catalog (month, archive_id)
          SELECT month, archive_id FROM usage_archive_pending WHERE singleton = 1
          ON CONFLICT DO NOTHING`),
        source.prepare("SELECT * FROM usage_archive_pending WHERE singleton = 1"),
      ])

      pending = reserved?.results[0] ?? null
    }

    if (!pending) break

    const batchRecord = pendingBatch.parse(pending)
    const archive = archives.find((entry) => entry.id === batchRecord.archive_id)

    if (!archive) throw new Error("Missing the assigned usage archive for a batch in progress.")

    if (accountSource) await checkAccountBatch(source, accountSource, batchRecord)

    const copied = await moveUsageBatch(
      source,
      archive.database,
      batchRecord,
      Boolean(accountSource),
    )

    moved += copied.count
    archive.bytes = copied.bytes
  }

  return moved
}

interface AccountSource {
  core: D1Database
  binding: string
}

async function eligibleAccountIds(
  source: D1Database,
  account: AccountSource,
  ids: string[],
  unsettledMonth?: string,
) {
  const identity = archiveId.parse(
    await source.prepare("SELECT id FROM account_usage_identity WHERE singleton = 1").first("id"),
  )
  const result = await account.core
    .prepare(`SELECT route.user_id FROM account_usage_routes AS route
    WHERE route.binding = ?1 AND route.shard_id = ?2 AND route.phase = 'active'
      AND route.user_id IN (SELECT value FROM json_each(?3))
      AND (?4 IS NULL OR NOT EXISTS (
        SELECT 1 FROM account_usage_adjustments AS adjustment
        WHERE adjustment.user_id = route.user_id AND adjustment.transfer_id = route.transfer_id
          AND adjustment.at >= unixepoch(?4 || '-01') * 1000
          AND adjustment.at < unixepoch(?4 || '-01', '+1 month') * 1000
      ))`)
    .bind(account.binding, identity, JSON.stringify(ids), unsettledMonth ?? null)
    .all<{ user_id: string }>()

  return result.results.map(({ user_id }) => user_id)
}

async function reserveAccountBatch(
  source: D1Database,
  account: AccountSource,
  oldestLiveMonth: string,
  archives: { id: string; bytes: number }[],
  warningBytes: number,
): Promise<PendingBatch | null> {
  let afterMonth = ""
  let afterUser = ""
  let month = ""
  let eligible: string[] = []

  for (let page = 0; page < 4 && !eligible.length; page++) {
    const result = await source
      .prepare(`SELECT usage.month, usage.user_id FROM usage_months AS usage
      JOIN account_usage_owners AS owner ON owner.user_id = usage.user_id AND owner.phase = 'active'
      WHERE usage.month < ?1 AND (usage.month > ?2 OR (usage.month = ?2 AND usage.user_id > ?3))
        AND NOT EXISTS (SELECT 1 FROM archived_usage_months AS archived
          WHERE archived.user_id = usage.user_id AND archived.month = usage.month)
      ORDER BY usage.month, usage.user_id LIMIT ?4`)
      .bind(oldestLiveMonth, afterMonth, afterUser, ROWS_PER_BATCH)
      .all<{ month: string; user_id: string }>()
    const first = result.results[0]

    if (!first) return null

    month = monthKey.parse(first.month)
    const ids = result.results.flatMap((row) => (row.month === month ? [row.user_id] : []))
    const last = ids.at(-1)

    if (!last) return null

    afterMonth = month
    afterUser = last
    eligible = await eligibleAccountIds(source, account, ids, month)
  }

  if (!eligible.length) return null

  const candidate = archives.find(({ bytes }) => bytes < warningBytes)

  if (!candidate) throw new Error("No usage archive has capacity for a new batch.")

  const [, , , reserved] = await source.batch<PendingBatch>([
    source
      .prepare(`INSERT INTO usage_archive_pending
      (singleton, id, month, archive_id, last_user_id, user_ids)
      SELECT 1, lower(hex(randomblob(16))), ?1, ?2, '', json_group_array(usage.user_id)
      FROM usage_months AS usage JOIN json_each(?3) AS approved ON approved.value = usage.user_id
      JOIN account_usage_owners AS owner ON owner.user_id = usage.user_id AND owner.phase = 'active'
      WHERE usage.month = ?1 AND NOT EXISTS (
        SELECT 1 FROM archived_usage_months WHERE user_id = usage.user_id AND month = usage.month
      )
      HAVING COUNT(*) > 0
      ON CONFLICT (singleton) DO NOTHING`)
      .bind(month, candidate.id, JSON.stringify(eligible)),
    source.prepare(`INSERT INTO archived_usage_months (user_id, month)
      SELECT value, pending.month FROM usage_archive_pending AS pending, json_each(pending.user_ids)
      WHERE pending.singleton = 1 ON CONFLICT DO NOTHING`),
    source.prepare(`INSERT INTO usage_archive_catalog (month, archive_id)
      SELECT month, archive_id FROM usage_archive_pending WHERE singleton = 1 ON CONFLICT DO NOTHING`),
    source.prepare("SELECT * FROM usage_archive_pending WHERE singleton = 1"),
  ])

  return reserved?.results[0] ?? null
}

async function checkAccountBatch(source: D1Database, account: AccountSource, batch: PendingBatch) {
  const ids = z
    .array(z.string())
    .min(1)
    .parse(JSON.parse(batch.user_ids ?? "null"))
  const eligible = await eligibleAccountIds(source, account, ids)

  if (eligible.length !== ids.length) throw new Error("An account archive batch is not active.")
}

async function moveUsageBatch(
  source: D1Database,
  archive: D1Database,
  batch: PendingBatch,
  accountSource: boolean,
): Promise<{ count: number; bytes: number }> {
  const userIds = batch.user_ids ?? "[]"
  const selection = accountSource
    ? "usage.user_id IN (SELECT value FROM json_each(?4))"
    : "usage.user_id <= ?2"
  const statements = []

  if (!accountSource) {
    statements.push(
      source
        .prepare(`INSERT INTO usage_archive_subjects (user_id, subject)
        SELECT user_id, lower(hex(randomblob(16))) FROM usage_months
        WHERE month = ?1 AND user_id <= ?2
          AND EXISTS (SELECT 1 FROM usage_archive_pending WHERE singleton = 1 AND id = ?3)
        ON CONFLICT (user_id) DO NOTHING`)
        .bind(batch.month, batch.last_user_id, batch.id),
    )
  }

  const query =
    source.prepare(`SELECT ids.subject, usage.turns, usage.input_tokens, usage.output_tokens
    FROM usage_months AS usage JOIN usage_archive_subjects AS ids USING (user_id)
    WHERE usage.month = ?1 AND ${selection}
      AND EXISTS (SELECT 1 FROM usage_archive_pending WHERE singleton = 1 AND id = ?3)
    ORDER BY usage.user_id`)

  statements.push(
    accountSource
      ? query.bind(batch.month, batch.last_user_id, batch.id, userIds)
      : query.bind(batch.month, batch.last_user_id, batch.id),
  )
  const result = (await source.batch(statements)).at(-1)
  const rows = usageRow.array().parse(result?.results)

  if (accountSource && rows.length !== z.array(z.string()).parse(JSON.parse(userIds)).length) {
    const pending = await source
      .prepare("SELECT id FROM usage_archive_pending WHERE singleton = 1")
      .first("id")

    if (pending !== batch.id) return { count: 0, bytes: await readD1Capacity(archive) }

    throw new Error("The account archive batch has missing source rows or subjects.")
  }

  const payload = JSON.stringify(rows)
  const [, verified] = await archive.batch<{ matches: number }>([
    archive
      .prepare(`INSERT INTO usage_history (month, subject, turns, input_tokens, output_tokens)
      SELECT ?1, subject, turns, input_tokens, output_tokens FROM (${jsonRows}) WHERE true
      ON CONFLICT (month, subject) DO NOTHING`)
      .bind(batch.month, payload),
    archive
      .prepare(`SELECT COUNT(*) AS matches FROM (${jsonRows}) AS batch
      JOIN usage_history AS saved ON saved.month = ?1 AND saved.subject = batch.subject
        AND saved.turns = batch.turns AND saved.input_tokens = batch.input_tokens
        AND saved.output_tokens = batch.output_tokens`)
      .bind(batch.month, payload),
  ])

  if (verified?.results[0]?.matches !== rows.length) {
    throw new Error("D1 usage archive copy differs from the source.")
  }

  const [removed] = await source.batch([
    accountSource
      ? source
          .prepare(`DELETE FROM usage_months WHERE month = ?1
          AND user_id IN (SELECT value FROM json_each(?4))
          AND EXISTS (SELECT 1 FROM usage_archive_pending WHERE singleton = 1 AND id = ?3)`)
          .bind(batch.month, batch.last_user_id, batch.id, userIds)
      : source
          .prepare(`DELETE FROM usage_months WHERE month = ?1 AND user_id <= ?2
          AND EXISTS (SELECT 1 FROM usage_archive_pending WHERE singleton = 1 AND id = ?3)`)
          .bind(batch.month, batch.last_user_id, batch.id),
    source
      .prepare("DELETE FROM usage_archive_pending WHERE singleton = 1 AND id = ?")
      .bind(batch.id),
  ])

  return {
    count: removed?.meta.changes ?? 0,
    bytes: z.int().nonnegative().parse(verified.meta.size_after),
  }
}
