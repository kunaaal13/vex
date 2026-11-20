import { z } from "zod"

const binding = z.templateLiteral(["ACCOUNT_USAGE_D1_", z.string().regex(/^[A-Z0-9_]+$/)])

/** Core holds identities and account assignments. Configured bindings hold active turn policy. */
export interface AccountUsageEnv {
  DB: D1Database
  ACCOUNT_USAGE_SHARDS?: string
  [binding: `ACCOUNT_USAGE_D1_${string}`]: D1Database | undefined
}

/** The service should fail closed until this account's sole write owner is reachable. */
export class AccountUsageUnavailable extends Error {
  constructor() {
    super("Account usage is temporarily unavailable. Try again.")
    this.name = "AccountUsageUnavailable"
  }
}

/** A provider revocation is a policy denial, even while an account moves or its shard is down. */
export class AccountUsageBlocked extends Error {
  constructor() {
    super("Your account is turned off.")
    this.name = "AccountUsageBlocked"
  }
}

/** The durable source-side transfer and ownership record. */
export const AccountUsageRoute = z.object({
  user_id: z.string().min(1),
  binding,
  shard_id: z.string().regex(/^[a-f0-9]{32}$/),
  transfer_id: z.uuid(),
  phase: z.enum(["copying", "sealing", "opening", "active"]),
  blocked_at: z.int().nullable(),
})

/** Authoritative route metadata; an absent row means core owns this account. */
export async function accountUsageRoute(db: D1Database, userId: string) {
  const row = await db
    .prepare(
      "SELECT user_id, binding, shard_id, transfer_id, phase, blocked_at FROM account_usage_routes WHERE user_id = ?",
    )
    .bind(userId)
    .first()

  return row ? AccountUsageRoute.parse(row) : null
}

/** Validates the static native-binding pool before the migration job can use it. */
export function accountUsageBindings(env: AccountUsageEnv) {
  const names = binding.array().parse(env.ACCOUNT_USAGE_SHARDS?.split(",") ?? [])

  if (new Set(names).size !== names.length)
    throw new Error("Duplicate account usage shard binding.")

  return names
}

/** Resolves the current owner, or null when the identity was revoked. */
export async function accountUsageAuthority(
  env: AccountUsageEnv,
  userId: string,
): Promise<D1Database | null> {
  if (!env.ACCOUNT_USAGE_SHARDS) return env.DB

  try {
    const route = await accountUsageRoute(env.DB, userId)

    if (!route) return env.DB

    if (route.blocked_at !== null) return null

    if (route.phase !== "active") throw new AccountUsageUnavailable()

    const database = env[route.binding]

    if (!database || !accountUsageBindings(env).includes(route.binding)) {
      throw new AccountUsageUnavailable()
    }

    const owner = await database
      .prepare(`SELECT 1 AS found FROM account_usage_owners AS owner
        JOIN account_usage_identity AS identity ON identity.id = ?1
        WHERE owner.user_id = ?2 AND owner.transfer_id = ?3 AND owner.phase = 'active'
          AND (owner.requires_grant = 0 OR EXISTS (SELECT 1 FROM whop_buyers WHERE user_id = ?2))`)
      .bind(route.shard_id, userId, route.transfer_id)
      .first("found")

    if (owner !== 1) throw new AccountUsageUnavailable()

    return database
  } catch {
    throw new AccountUsageUnavailable()
  }
}

/** Resolves the database for a policy write. Revoked accounts cannot receive new writes. */
export async function accountUsageDatabase(
  env: AccountUsageEnv,
  userId: string,
): Promise<D1Database> {
  const authority = await accountUsageAuthority(env, userId)

  if (!authority) throw new AccountUsageBlocked()

  return authority
}
