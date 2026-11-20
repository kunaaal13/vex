import { z } from "zod"

import {
  accountUsageBindings,
  type AccountUsageEnv,
  AccountUsageRoute,
} from "./account-usage-routing"
import { D1_WARNING_BYTES, readD1Capacity } from "./d1-capacity"

const accountLimit = z.object({
  turns_per_month: z.int().nullable(),
  disabled: z.union([z.literal(0), z.literal(1)]),
})
const buyerGrant = z.object({
  email: z.string(),
  member_id: z.string(),
  invitation_id: z.string().nullable(),
  paid_until: z.int(),
  checked_at: z.int(),
})
const counters = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  turns: z.int().nonnegative(),
  input_tokens: z.int().nonnegative(),
  output_tokens: z.int().nonnegative(),
})

const shardId = z.string().regex(/^[a-f0-9]{32}$/)
const routeColumns = "user_id, binding, shard_id, transfer_id, phase, blocked_at"

type Route = z.infer<typeof AccountUsageRoute>

interface Shard {
  binding: Route["binding"]
  database: D1Database
  id: string
  bytes: number
}

async function loadShards(env: AccountUsageEnv): Promise<Shard[]> {
  const names = accountUsageBindings(env)
  const shards = await Promise.all(
    names.map(async (binding) => {
      const database = env[binding]

      if (!database) throw new Error(`Account usage shard ${binding} is missing.`)

      const identity = await database
        .prepare("SELECT id FROM account_usage_identity WHERE singleton = 1")
        .all<{ id: string }>()
      const id = shardId.parse(identity.results[0]?.id)
      const bytes = z.int().nonnegative().parse(identity.meta.size_after)

      console.info("d1.account_usage.capacity", { binding, bytes, warningBytes: D1_WARNING_BYTES })

      return { binding, database, id, bytes }
    }),
  )

  if (new Set(shards.map(({ id }) => id)).size !== shards.length) {
    throw new Error("Account usage shards must refer to distinct databases.")
  }

  return shards
}

function accountQueries(db: D1Database, userId: string) {
  return [
    db.prepare("SELECT turns_per_month, disabled FROM user_limits WHERE user_id = ?").bind(userId),
    db
      .prepare(
        "SELECT email, member_id, invitation_id, paid_until, checked_at FROM whop_buyers WHERE user_id = ?",
      )
      .bind(userId),
    db
      .prepare(
        "SELECT month, turns, input_tokens, output_tokens FROM usage_months WHERE user_id = ? ORDER BY month",
      )
      .bind(userId),
    db.prepare("SELECT subject FROM usage_archive_subjects WHERE user_id = ?").bind(userId),
  ]
}

function accountSnapshot(results: readonly D1Result[]) {
  const [limits, grant, usage, subject] = results

  return {
    limits: accountLimit.optional().parse(limits?.results[0]),
    grant: buyerGrant.optional().parse(grant?.results[0]),
    usage: counters.array().parse(usage?.results),
    subject: z.object({ subject: shardId }).parse(subject?.results[0]).subject,
  }
}

async function startTransfer(core: D1Database, target: Shard) {
  const pending = await core
    .prepare(`INSERT INTO account_usage_routes (user_id, binding, shard_id, transfer_id, phase)
      SELECT account.id, ?1, ?2, ?3, 'copying' FROM user AS account
      WHERE account.workos_user_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM usage_archive_pending WHERE singleton = 1)
        AND NOT EXISTS (SELECT 1 FROM account_usage_routes WHERE phase != 'active')
        AND NOT EXISTS (SELECT 1 FROM account_usage_routes WHERE user_id = account.id)
        AND NOT EXISTS (SELECT 1 FROM account_usage_adjustments WHERE user_id = account.id AND transfer_id IS NULL)
        AND EXISTS (SELECT 1 FROM usage_months WHERE user_id = account.id)
      ORDER BY account.id LIMIT 1 RETURNING ${routeColumns}`)
    .bind(target.binding, target.id, crypto.randomUUID())
    .first()

  return pending ? AccountUsageRoute.parse(pending) : null
}

async function copyAccount(core: D1Database, target: D1Database, route: Route) {
  const [, ...rows] = await core.batch([
    core
      .prepare(`INSERT INTO usage_archive_subjects (user_id, subject)
        VALUES (?, lower(hex(randomblob(16)))) ON CONFLICT (user_id) DO NOTHING`)
      .bind(route.user_id),
    ...accountQueries(core, route.user_id),
  ])
  const snapshot = accountSnapshot(rows)
  const loading = `EXISTS (SELECT 1 FROM account_usage_owners
    WHERE user_id = ?1 AND transfer_id = ?2 AND phase = 'loading')`
  const statements = [
    target
      .prepare(`INSERT INTO account_usage_owners (user_id, transfer_id, phase, requires_grant)
        VALUES (?1, ?2, 'loading', ?3)
        ON CONFLICT (user_id) DO UPDATE SET phase = 'loading'
        WHERE transfer_id = excluded.transfer_id AND phase = 'staged' AND requires_grant = excluded.requires_grant`)
      .bind(route.user_id, route.transfer_id, snapshot.grant ? 1 : 0),
    target
      .prepare(`INSERT INTO usage_archive_subjects (user_id, subject)
        SELECT ?1, ?3 WHERE ${loading} ON CONFLICT (user_id) DO NOTHING`)
      .bind(route.user_id, route.transfer_id, snapshot.subject),
  ]

  if (snapshot.limits) {
    statements.push(
      target
        .prepare(`INSERT INTO user_limits SELECT ?1, ?3, ?4 WHERE ${loading}
          ON CONFLICT (user_id) DO NOTHING`)
        .bind(
          route.user_id,
          route.transfer_id,
          snapshot.limits.turns_per_month,
          snapshot.limits.disabled,
        ),
    )
  }

  if (snapshot.grant) {
    const grant = snapshot.grant

    statements.push(
      target
        .prepare(`INSERT INTO whop_buyers SELECT ?3, ?4, ?5, ?1, ?6, ?7 WHERE ${loading}
          ON CONFLICT (user_id) DO NOTHING`)
        .bind(
          route.user_id,
          route.transfer_id,
          grant.email,
          grant.member_id,
          grant.invitation_id,
          grant.paid_until,
          grant.checked_at,
        ),
    )
  }

  statements.push(
    target
      .prepare(`INSERT INTO usage_months (user_id, month, turns, input_tokens, output_tokens)
        SELECT ?1, value ->> '$.month', value ->> '$.turns', value ->> '$.input_tokens',
          value ->> '$.output_tokens' FROM json_each(?3) WHERE ${loading}
        ON CONFLICT (user_id, month) DO NOTHING`)
      .bind(route.user_id, route.transfer_id, JSON.stringify(snapshot.usage)),
    target
      .prepare(
        `UPDATE account_usage_owners SET phase = 'staged' WHERE user_id = ?1 AND transfer_id = ?2 AND phase = 'loading'`,
      )
      .bind(route.user_id, route.transfer_id),
    ...accountQueries(target, route.user_id),
  )

  const results = await target.batch(statements)
  const copied = accountSnapshot(results.slice(-4))

  if (JSON.stringify(snapshot) !== JSON.stringify(copied)) {
    throw new Error("Account usage copy differs from its frozen source.")
  }

  const staged = await target
    .prepare("SELECT phase FROM account_usage_owners WHERE user_id = ? AND transfer_id = ?")
    .bind(route.user_id, route.transfer_id)
    .first("phase")

  if (staged !== "staged" && staged !== "active") {
    throw new Error("The selected shard could not stage the account.")
  }
}

async function sealCore(core: D1Database, route: Route) {
  const sealing = `EXISTS (SELECT 1 FROM account_usage_routes
    WHERE user_id = ?1 AND transfer_id = ?2 AND phase = 'sealing')`

  await core.batch([
    core
      .prepare(
        "UPDATE account_usage_routes SET phase = 'sealing' WHERE user_id = ? AND transfer_id = ? AND phase = 'copying'",
      )
      .bind(route.user_id, route.transfer_id),
    // Old builds and accidental binding rollbacks must refuse this account at their core policy check.
    core
      .prepare(`INSERT INTO user_limits (user_id, disabled) SELECT ?1, 1 WHERE ${sealing}
        ON CONFLICT (user_id) DO UPDATE SET disabled = 1`)
      .bind(route.user_id, route.transfer_id),
    core
      .prepare(
        "UPDATE account_usage_routes SET phase = 'opening' WHERE user_id = ? AND transfer_id = ? AND phase = 'sealing'",
      )
      .bind(route.user_id, route.transfer_id),
  ])
}

async function finishTransfer(core: D1Database, target: Shard, route: Route) {
  if (route.phase === "copying") {
    await copyAccount(core, target.database, route)
    await sealCore(core, route)
  }

  const phase = await core
    .prepare("SELECT phase FROM account_usage_routes WHERE user_id = ? AND transfer_id = ?")
    .bind(route.user_id, route.transfer_id)
    .first("phase")

  if (phase !== "opening" && phase !== "active") {
    throw new Error("The account source has not sealed its writes.")
  }

  const [, owner] = await target.database.batch<{ phase: string }>([
    target.database
      .prepare(
        "UPDATE account_usage_owners SET phase = 'active' WHERE user_id = ? AND transfer_id = ? AND phase = 'staged'",
      )
      .bind(route.user_id, route.transfer_id),
    target.database
      .prepare("SELECT phase FROM account_usage_owners WHERE user_id = ? AND transfer_id = ?")
      .bind(route.user_id, route.transfer_id),
  ])

  if (owner?.results[0]?.phase !== "active")
    throw new Error("The account destination is unavailable.")

  // Publish the route and retire the frozen source copy in the same transaction.
  await core.batch([
    core
      .prepare(
        "UPDATE account_usage_routes SET phase = 'sealing' WHERE user_id = ? AND transfer_id = ? AND phase = 'opening'",
      )
      .bind(route.user_id, route.transfer_id),
    core
      .prepare(`DELETE FROM usage_months WHERE user_id = ?1 AND EXISTS (
        SELECT 1 FROM account_usage_routes WHERE user_id = ?1 AND transfer_id = ?2 AND phase = 'sealing'
      )`)
      .bind(route.user_id, route.transfer_id),
    core
      .prepare(
        "UPDATE account_usage_routes SET phase = 'active' WHERE user_id = ? AND transfer_id = ? AND phase = 'sealing'",
      )
      .bind(route.user_id, route.transfer_id),
  ])
}

/** Moves one live account or resumes its durable cutover, without transferring global credentials. */
export async function transferAccountUsage(env: AccountUsageEnv, threshold = D1_WARNING_BYTES) {
  if (!env.ACCOUNT_USAGE_SHARDS) return false

  const core = env.DB
  const shards = await loadShards(env)
  const pending = await core
    .prepare(`SELECT ${routeColumns} FROM account_usage_routes WHERE phase != 'active' LIMIT 1`)
    .first()
  let route = pending ? AccountUsageRoute.parse(pending) : null

  if (!route) {
    const capacity = await readD1Capacity(core)

    if (capacity < threshold) return false

    const destination = shards.find(({ bytes }) => bytes < D1_WARNING_BYTES)

    if (!destination) throw new Error("No account usage shard has room for a new account.")

    route = await startTransfer(core, destination)
  }

  if (!route) return false

  const target = shards.find(
    ({ id, binding }) => id === route.shard_id && binding === route.binding,
  )

  if (!target) throw new Error("The account transfer's assigned shard is unavailable.")

  await finishTransfer(core, target, route)

  return true
}
