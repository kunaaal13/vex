import { and, eq, gt, isNull, or, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { accountUsageDatabase, type AccountUsageEnv } from "../database/account-usage-routing"
import { whopBuyers } from "../database/d1/auth"
import { singleFlight } from "../lib/single-flight"
import { type WhopEnv, type WhopPurchase, type WhopSend, whopPaidUntil } from "./whop"

/** Whop access is checked only for accounts with purchase provenance. */
export type BuyerEnv = WhopEnv & AccountUsageEnv

const REFUND_CHECK_MS = 30_000
const LAPSED_CHECK_MS = 5_000
const INVITE_RESERVATION_MS = 120_000

// Requests in one isolate that check the same membership at once share a single Whop call.
const paidUntilCheck = singleFlight<number | null>()

/** A purchase invitation awaiting a verified WorkOS user, or a linked buyer's grant. */
export type BuyerGrant = typeof whopBuyers.$inferSelect

/** Find an invitation reservation during account creation. */
export function buyerInvite(db: D1Database, email: string): Promise<BuyerGrant | undefined> {
  return drizzle(db).select().from(whopBuyers).where(eq(whopBuyers.email, email)).get()
}

/** Reserve billing provenance before WorkOS sends an invitation. */
export async function reserveBuyerInvite(
  database: D1Database,
  email: string,
  purchase: WhopPurchase,
): Promise<number | null> {
  const checkedAt = Date.now()
  const grant = { ...purchase, email, checkedAt, invitationId: null }
  const reserved = await drizzle(database)
    .insert(whopBuyers)
    .values(grant)
    .onConflictDoUpdate({
      target: whopBuyers.email,
      set: grant,
      setWhere: sql`${whopBuyers.userId} is null and ${whopBuyers.checkedAt} < ${checkedAt - INVITE_RESERVATION_MS}`,
    })
    .returning({ email: whopBuyers.email })
    .get()

  return reserved ? checkedAt : null
}

/** Match only the invitation issued by the exact reservation. */
export async function recordBuyerInvite(
  db: D1Database,
  email: string,
  reservedAt: number,
  invitationId: string,
) {
  const recorded = await drizzle(db)
    .update(whopBuyers)
    .set({ invitationId })
    .where(and(eq(whopBuyers.email, email), eq(whopBuyers.checkedAt, reservedAt)))
    .returning({ invitationId: whopBuyers.invitationId })
    .get()

  if (!recorded) throw new Error("Could not link the Whop invitation")
}

/** Claim a paid invitation before creating the user. Retrying the same identity is safe. */
export async function claimBuyerInvite(db: D1Database, invitationId: string, userId: string) {
  const claim = await drizzle(db)
    .update(whopBuyers)
    .set({ userId })
    .where(
      and(
        eq(whopBuyers.invitationId, invitationId),
        gt(whopBuyers.paidUntil, Date.now()),
        or(isNull(whopBuyers.userId), eq(whopBuyers.userId, userId)),
      ),
    )
    .returning({ userId: whopBuyers.userId })
    .get()

  return Boolean(claim)
}

/** Attach the purchase grant for an address to the account that links to it. */
export async function claimBuyerGrant(db: D1Database, email: string, userId: string) {
  const claim = await drizzle(db)
    .update(whopBuyers)
    .set({ userId })
    .where(
      and(
        eq(whopBuyers.email, email),
        or(isNull(whopBuyers.userId), eq(whopBuyers.userId, userId)),
      ),
    )
    .returning({ userId: whopBuyers.userId })
    .get()

  return Boolean(claim)
}

/**
 * Use a short checked period for active requests and never cache beyond the paid boundary. A Whop
 * outage falls back to the stored paid term; null means a lapsed grant Whop could not re-check.
 */
export async function buyerGrantLive(
  env: BuyerEnv,
  grant: BuyerGrant,
  refresh = false,
  send?: WhopSend,
): Promise<boolean | null> {
  const db = grant.userId ? await accountUsageDatabase(env, grant.userId) : env.DB

  if (grant.userId && db !== env.DB) {
    const routed = await drizzle(db)
      .select()
      .from(whopBuyers)
      .where(eq(whopBuyers.userId, grant.userId))
      .get()

    if (!routed) return false

    grant = routed
  }

  const now = Date.now()
  const checkedFor = now - grant.checkedAt

  if (!refresh && checkedFor < REFUND_CHECK_MS) {
    if (grant.paidUntil > now) return true

    // A lapsed purchase is the answer a renewal reverses, so it is cached only briefly.
    if (grant.paidUntil === 0 && checkedFor < LAPSED_CHECK_MS) return false
  }

  const current = await paidUntilCheck(grant.memberId, () =>
    whopPaidUntil(env, grant.memberId, now, send),
  )

  // When Whop cannot answer, the stored term still admits its buyer until it ends; only a lapsed
  // grant, which a renewal Whop cannot confirm might have reversed, stays unknown.
  if (current === null) return grant.paidUntil > Date.now() ? true : null

  const checked = await drizzle(db)
    .update(whopBuyers)
    .set({ paidUntil: current, checkedAt: now })
    .where(and(eq(whopBuyers.email, grant.email), eq(whopBuyers.checkedAt, grant.checkedAt)))
    .returning({ paidUntil: whopBuyers.paidUntil })
    .get()

  if (checked) return checked.paidUntil > Date.now()

  const latest = await buyerInvite(db, grant.email)

  return Boolean(
    latest && latest.paidUntil > Date.now() && Date.now() - latest.checkedAt < REFUND_CHECK_MS,
  )
}

/** Manual grants have no Whop row and never make a Whop request. */
export async function buyerAccessLive(
  env: BuyerEnv,
  userId: string,
  refresh = false,
  send?: WhopSend,
): Promise<boolean | null> {
  const db = await accountUsageDatabase(env, userId)
  const grant = await drizzle(db)
    .select()
    .from(whopBuyers)
    .where(eq(whopBuyers.userId, userId))
    .get()

  return grant ? buyerGrantLive(env, grant, refresh, send) : true
}
