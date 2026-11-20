import { z } from "zod"

import { addTokens, monthOf, refundTurn } from "../usage/monthly-turns"
import {
  type AccountUsageEnv,
  accountUsageBindings,
  accountUsageRoute,
} from "./account-usage-routing"

const INVOCATION_GRACE_MS = 60 * 60 * 1000
const RETRY_DELAY_MS = 15 * 60 * 1000
const BATCH_SIZE = 60
const adjustment = z.object({
  id: z.string().min(1),
  user_id: z.string().min(1),
  at: z.int(),
  turns_delta: z.union([z.literal(-1), z.literal(0)]),
  input_tokens: z.int().nonnegative(),
  output_tokens: z.int().nonnegative(),
  transfer_id: z.string().nullable(),
})

type Adjustment = z.infer<typeof adjustment>

/** Records a refund or token count before a transfer can change its write owner. */
export async function recordAccountUsageAdjustment(
  env: AccountUsageEnv,
  userId: string,
  at: number,
  change: { turnsDelta?: -1; inputTokens?: number; outputTokens?: number; id?: string },
): Promise<void> {
  const turns = change.turnsDelta ?? 0
  const input = change.inputTokens ?? 0
  const output = change.outputTokens ?? 0

  if (!env.ACCOUNT_USAGE_SHARDS) {
    if (turns === -1) await refundTurn(env.DB, userId, at)

    if (input || output) await addTokens(env.DB, userId, at, { input, output })

    return
  }

  const id = change.id ?? crypto.randomUUID()

  await env.DB.prepare(`INSERT INTO account_usage_adjustments
      (id, user_id, at, turns_delta, input_tokens, output_tokens, transfer_id)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6,
      (SELECT transfer_id FROM account_usage_routes WHERE user_id = ?2)
    WHERE NOT EXISTS (SELECT 1 FROM account_usage_adjustments_applied WHERE id = ?1)
    ON CONFLICT (id) DO NOTHING`)
    .bind(id, userId, at, turns, input, output)
    .run()

  const row = await env.DB.prepare("SELECT * FROM account_usage_adjustments WHERE id = ?")
    .bind(id)
    .first()

  if (row) await deliverOne(env, adjustment.parse(row))
}

async function deliverOne(env: AccountUsageEnv, row: Adjustment) {
  const route = await accountUsageRoute(env.DB, row.user_id)

  if (row.transfer_id === null) {
    // The route reservation checks this outbox in the same core database.
    if (route) return

    await applyCore(env.DB, row)

    return
  }

  if (!route || route.transfer_id !== row.transfer_id || route.phase !== "active") return

  const owner = env[route.binding]

  if (!owner || !accountUsageBindings(env).includes(route.binding)) {
    throw new Error("The accounting adjustment's assigned shard is unavailable.")
  }

  // Settling an already-recorded adjustment never grants an account access.
  const month = monthOf(row.at)
  const ownerReady = `EXISTS (SELECT 1 FROM account_usage_owners AS owner
    JOIN account_usage_identity AS identity ON identity.id = ?8
    WHERE owner.user_id = ?1 AND owner.transfer_id = ?7 AND owner.phase = 'active')`
  const unseen = "NOT EXISTS (SELECT 1 FROM account_usage_adjustments_applied WHERE id = ?6)"
  const args = [
    row.user_id,
    month,
    row.turns_delta,
    row.input_tokens,
    row.output_tokens,
    row.id,
    row.transfer_id,
    route.shard_id,
  ]
  const [, , applied] = await owner.batch([
    owner
      .prepare(`INSERT INTO usage_months (user_id, month, turns, input_tokens, output_tokens)
      SELECT ?1, ?2, 0, ?4, ?5 WHERE ${ownerReady} AND ${unseen} AND (?4 > 0 OR ?5 > 0)
      ON CONFLICT (user_id, month) DO UPDATE SET
        input_tokens = usage_months.input_tokens + excluded.input_tokens,
        output_tokens = usage_months.output_tokens + excluded.output_tokens`)
      .bind(...args),
    owner
      .prepare(`UPDATE usage_months SET turns = MAX(turns + ?3, 0)
      WHERE user_id = ?1 AND month = ?2 AND ?3 != 0 AND ${ownerReady} AND ${unseen}`)
      .bind(...args),
    owner
      .prepare(`INSERT INTO account_usage_adjustments_applied (id, user_id, acknowledged_at)
      SELECT ?6, ?1, NULL WHERE ${ownerReady} ON CONFLICT (id) DO NOTHING RETURNING id`)
      .bind(...args),
  ])

  // An existing marker proves a retry was already applied even if this insert changed nothing.
  const marked =
    applied?.results[0] ??
    (await owner
      .prepare(`SELECT applied.id FROM account_usage_adjustments_applied AS applied
        JOIN account_usage_identity AS identity ON identity.id = ?3
        JOIN account_usage_owners AS owner ON owner.user_id = applied.user_id AND owner.transfer_id = ?4
        WHERE applied.id = ?1 AND applied.user_id = ?2 AND owner.phase = 'active'`)
      .bind(row.id, row.user_id, route.shard_id, route.transfer_id)
      .first())

  if (!marked) throw new Error("The accounting adjustment's assigned owner could not be verified.")

  await env.DB.batch([
    env.DB.prepare(`INSERT INTO account_usage_adjustments_applied (id, user_id, acknowledged_at)
      SELECT id, user_id, ?3 FROM account_usage_adjustments
      WHERE id = ?1 AND transfer_id = ?2 AND turns_delta = -1
      ON CONFLICT (id) DO NOTHING`).bind(row.id, row.transfer_id, Date.now()),
    env.DB.prepare("DELETE FROM account_usage_adjustments WHERE id = ? AND transfer_id = ?").bind(
      row.id,
      row.transfer_id,
    ),
  ])
  await owner
    .prepare(`UPDATE account_usage_adjustments_applied SET acknowledged_at = ?
    WHERE id = ? AND acknowledged_at IS NULL`)
    .bind(Date.now(), row.id)
    .run()
}

async function applyCore(core: D1Database, row: Adjustment) {
  const pending = `EXISTS (SELECT 1 FROM account_usage_adjustments
    WHERE id = ?6 AND user_id = ?1 AND transfer_id IS NULL)
    AND NOT EXISTS (SELECT 1 FROM account_usage_routes WHERE user_id = ?1)`
  const args = [
    row.user_id,
    monthOf(row.at),
    row.turns_delta,
    row.input_tokens,
    row.output_tokens,
    row.id,
  ]

  await core.batch([
    core
      .prepare(`INSERT INTO usage_months (user_id, month, turns, input_tokens, output_tokens)
      SELECT ?1, ?2, 0, ?4, ?5 WHERE ${pending} AND (?4 > 0 OR ?5 > 0)
      ON CONFLICT (user_id, month) DO UPDATE SET
        input_tokens = usage_months.input_tokens + excluded.input_tokens,
        output_tokens = usage_months.output_tokens + excluded.output_tokens`)
      .bind(...args),
    core
      .prepare(`UPDATE usage_months SET turns = MAX(turns + ?3, 0)
      WHERE user_id = ?1 AND month = ?2 AND ?3 != 0 AND ${pending}`)
      .bind(...args),
    core
      .prepare(`INSERT INTO account_usage_adjustments_applied (id, user_id, acknowledged_at)
      SELECT ?6, ?1, ?7 WHERE ${pending} AND ?3 = -1
      ON CONFLICT (id) DO NOTHING`)
      .bind(...args, Date.now()),
    core
      .prepare(`DELETE FROM account_usage_adjustments WHERE id = ?6 AND ${pending}`)
      .bind(...args),
  ])
}

/** Retries pending adjustments and retires only acknowledged, expired deduplication markers. */
export async function deliverAccountUsageAdjustments(env: AccountUsageEnv): Promise<void> {
  if (!env.ACCOUNT_USAGE_SHARDS) return

  const pending =
    await env.DB.prepare(`SELECT adjustment.* FROM account_usage_adjustments AS adjustment
    LEFT JOIN account_usage_routes AS route ON route.user_id = adjustment.user_id
      WHERE adjustment.retry_at <= ?1 AND (
        (adjustment.transfer_id IS NULL AND route.user_id IS NULL)
        OR (adjustment.transfer_id = route.transfer_id AND route.phase = 'active')
      )
    ORDER BY adjustment.retry_at, adjustment.at LIMIT ?2`)
      .bind(Date.now(), BATCH_SIZE)
      .all()

  let failed = false

  for (const row of adjustment.array().parse(pending.results)) {
    try {
      await deliverOne(env, row)
    } catch {
      failed = true
      await env.DB.prepare("UPDATE account_usage_adjustments SET retry_at = ? WHERE id = ?")
        .bind(Date.now() + RETRY_DELAY_MS, row.id)
        .run()
    }
  }

  const bindings = accountUsageBindings(env)
  const selected = bindings[Math.floor(Date.now() / 300_000) % bindings.length]
  const owner = selected ? env[selected] : undefined

  if (owner) {
    const unacknowledged = await owner
      .prepare(`SELECT id FROM account_usage_adjustments_applied
      WHERE acknowledged_at IS NULL LIMIT ?`)
      .bind(BATCH_SIZE)
      .all<{ id: string }>()

    for (const { id } of unacknowledged.results) {
      const queued = await env.DB.prepare("SELECT id FROM account_usage_adjustments WHERE id = ?")
        .bind(id)
        .first()

      if (!queued) {
        await owner
          .prepare(`UPDATE account_usage_adjustments_applied SET acknowledged_at = ?
          WHERE id = ? AND acknowledged_at IS NULL`)
          .bind(Date.now(), id)
          .run()
      }
    }

    await owner
      .prepare(`DELETE FROM account_usage_adjustments_applied
      WHERE id IN (SELECT id FROM account_usage_adjustments_applied
        WHERE acknowledged_at < ? ORDER BY acknowledged_at LIMIT ?)`)
      .bind(Date.now() - INVOCATION_GRACE_MS, BATCH_SIZE)
      .run()
  }

  if (failed) throw new Error("Some account usage adjustments could not be delivered.")
}
