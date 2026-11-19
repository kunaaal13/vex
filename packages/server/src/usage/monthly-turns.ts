import type { Person } from "@vex/core/usage/schema"
import { and, eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { user, whopBuyers } from "../database/d1/auth"
import { usageMonths, userLimits, userRoles } from "../database/d1/membership"
import { type BuyerEnv, buyerGrantLive } from "../entitlement/buyer-access"
import type { WhopSend } from "../entitlement/whop"

/** Per-user monthly usage and the owner's limits, in D1. Effectful. */

/** A calendar month in UTC, `YYYY-MM`: usage resets when it changes. */
export const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7)

/** When the month of `now` ends (UTC), for "resets on …". */
export function monthEnd(now: number): number {
  const date = new Date(now)

  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
}

/** Where a buyer whose Whop term ended starts a new one. */
export const RENEW_URL = "https://whop.com/checkout/plan_h9kcP6Hg32KKt"

/** Why a turn may not start: the user is turned off, paid no more, or used this month's turns. */
export type TurnRefusal =
  | { reason: "disabled" }
  | { reason: "billing"; endedAt: number | null }
  | { reason: "cap"; cap: number; used: number; resetsAt: number }

/** What the chat says when a turn is refused: why, and what to do. */
export function refusalText(refusal: TurnRefusal): string {
  if (refusal.reason === "disabled") {
    return "Your account is turned off. Ask the owner of this Vex to turn it back on."
  }

  // An ended purchase is the buyer's own to renew: the owner cannot, and asking them wastes a day.
  // The wording names the term on record rather than asserting a lapse, because a Whop outage
  // never let anyone check whether a renewal happened after that date.
  if (refusal.reason === "billing") {
    const ended =
      refusal.endedAt === null
        ? "Your Vex subscription has no paid term on record."
        : `Your Vex subscription's paid term ended on ${new Date(
            refusal.endedAt,
          ).toLocaleDateString("en", {
            day: "numeric",
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          })}.`

    return `${ended} Renew your subscription at ${RENEW_URL} and send your next message; a new term applies as soon as Whop takes the payment.`
  }

  const resets = new Date(refusal.resetsAt).toLocaleDateString("en", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  })

  return `You have used this month's ${refusal.cap} turns. They reset on ${resets}; ask the owner of this Vex to raise your limit.`
}

/**
 * Counts one turn for the user this month, unless they are turned off or at their cap; then it
 * counts nothing and says why.
 */
export async function claimTurn(
  db: D1Database,
  userId: string,
  now: number,
): Promise<TurnRefusal | null> {
  const month = monthOf(now)
  // D1 serializes the conditional write; the batch keeps the refusal snapshot with it.
  const [claim, snapshot] = await db.batch<{
    disabled: number
    lapsed_at: number | null
    cap: number | null
    used: number
  }>([
    db
      .prepare(`
      INSERT INTO usage_months (user_id, month, turns)
      SELECT ?1, ?2, 1
      WHERE NOT EXISTS (
        SELECT 1 FROM user_limits
        WHERE user_id = ?1 AND (
          disabled != 0 OR turns_per_month <= COALESCE(
            (SELECT turns FROM usage_months WHERE user_id = ?1 AND month = ?2), 0
          )
        )
      )
      AND NOT EXISTS (SELECT 1 FROM whop_buyers WHERE user_id = ?1 AND paid_until <= ?3)
      ON CONFLICT (user_id, month) DO UPDATE SET turns = usage_months.turns + 1
    `)
      .bind(userId, month, now),
    db
      .prepare(`
      SELECT COALESCE(l.disabled, 0) AS disabled,
        CASE WHEN u.email IS NULL OR u.paid_until > ?3 THEN NULL ELSE u.paid_until END AS lapsed_at,
        l.turns_per_month AS cap, COALESCE(m.turns, 0) AS used
      FROM (SELECT ?1 AS user_id) AS account
      LEFT JOIN user_limits AS l ON l.user_id = account.user_id
      LEFT JOIN usage_months AS m ON m.user_id = account.user_id AND m.month = ?2
      LEFT JOIN whop_buyers AS u ON u.user_id = account.user_id
    `)
      .bind(userId, month, now),
  ])

  if (!claim || !snapshot) throw new Error("Monthly turn admission returned no result")

  if (claim.meta.changes > 0) return null

  const status = snapshot.results[0]

  if (!status) throw new Error("Monthly turn admission returned no status")

  if (status.disabled) return { reason: "disabled" }

  if (status.lapsed_at !== null) {
    return { reason: "billing", endedAt: status.lapsed_at > 0 ? status.lapsed_at : null }
  }

  if (status.cap !== null) {
    return { reason: "cap", cap: status.cap, used: status.used, resetsAt: monthEnd(now) }
  }

  throw new Error("Monthly turn admission failed")
}

/**
 * Gives back the turn a refusal took. A turn that ended before the machine was given it ran
 * nothing, and the chat tells the person to send it again: charging for that would charge twice.
 */
export async function refundTurn(db: D1Database, userId: string, now: number): Promise<void> {
  await db
    .prepare(`UPDATE usage_months SET turns = MAX(turns - 1, 0) WHERE user_id = ?1 AND month = ?2`)
    .bind(userId, monthOf(now))
    .run()
}

/** Adds a turn's tokens to the user's month. */
export async function addTokens(
  db: D1Database,
  userId: string,
  now: number,
  tokens: { input: number; output: number },
): Promise<void> {
  await drizzle(db)
    .insert(usageMonths)
    .values({
      userId,
      month: monthOf(now),
      inputTokens: tokens.input,
      outputTokens: tokens.output,
    })
    .onConflictDoUpdate({
      target: [usageMonths.userId, usageMonths.month],
      set: {
        inputTokens: sql`${usageMonths.inputTokens} + ${tokens.input}`,
        outputTokens: sql`${usageMonths.outputTokens} + ${tokens.output}`,
      },
    })
}

/**
 * Why this account may not start a turn right now, or null when it may. A provider that cannot
 * answer leaves the stored term in place; `paid_until` already bounds it.
 *
 * The owner's switch and the purchase grant are read in one round trip: they answer different
 * questions about the same account and neither depends on the other. A turned-off account still
 * answers without asking Whop, so it costs no provider call.
 */
export async function accountRefusal(
  env: BuyerEnv,
  userId: string,
  now = Date.now(),
  send?: WhopSend,
): Promise<TurnRefusal | null> {
  const [limits, grant] = await Promise.all([
    drizzle(env.DB)
      .select({ disabled: userLimits.disabled })
      .from(userLimits)
      .where(eq(userLimits.userId, userId))
      .limit(1),
    drizzle(env.DB).select().from(whopBuyers).where(eq(whopBuyers.userId, userId)).get(),
  ])

  if (limits[0]?.disabled) return { reason: "disabled" }

  const live = grant ? await buyerGrantLive(env, grant, false, send) : true

  if (live !== false) return null

  // `paid_until` of 0 means Whop never recorded a paid period, so there is no end date to name.
  const endedAt = grant && grant.paidUntil > 0 && grant.paidUntil <= now ? grant.paidUntil : null

  return { reason: "billing", endedAt }
}

/**
 * Whether the owner or an ended Whop purchase prevents this account from using Vex. `send` answers
 * in Whop's place, for a test that needs an outage or an ended term.
 */
export async function isDisabled(env: BuyerEnv, userId: string, send?: WhopSend): Promise<boolean> {
  return (await accountRefusal(env, userId, Date.now(), send)) !== null
}

/**
 * One turn's account verdict. The policy is read on the first ask and every later check in the
 * same turn gets that answer back, so a turn pays for one account read however many places ask,
 * and no two checks in one turn can disagree. `disconnectAccount` is what stops a turn whose
 * owner is turned off after the verdict was taken.
 */
export class TurnAccount {
  private verdict: Promise<TurnRefusal | null> | undefined

  constructor(
    private readonly env: BuyerEnv,
    private readonly userId: string,
  ) {}

  /** Why this account may not run the turn, or null when it may; read once per turn. */
  refusal(): Promise<TurnRefusal | null> {
    return (this.verdict ??= accountRefusal(this.env, this.userId))
  }

  /** Whether this turn's account is turned off or unpaid, from the turn's single verdict. */
  async blocked(): Promise<boolean> {
    return (await this.refusal()) !== null
  }
}

/**
 * How long one Durable Object reuses an allowed verdict: long enough to take two D1 reads and a
 * Whop call off a streamed turn's frame path, short enough that turning an account off lands while
 * the user is still looking at the screen.
 */
export const ACCESS_CACHE_MS = 5_000

/**
 * One Durable Object's memory of the account-policy verdict, for the paths that ask once per event.
 * Only "not disabled" is remembered: a refused account is answered fresh every time, so a re-enable
 * takes effect on the next event, and a provider failure is never stored as a decision.
 */
export class AccountAccess {
  private allowedAt = 0

  constructor(
    private readonly env: BuyerEnv,
    private readonly userId: string | undefined,
  ) {}

  /** Whether the account is turned off, answering from a recent "no" while one is in hand. */
  async disabled(now: number): Promise<boolean> {
    if (!this.userId) return true

    if (now - this.allowedAt < ACCESS_CACHE_MS) return false

    // A D1 or Whop failure is not a policy answer, so it holds the account open rather than shut.
    const disabled = await isDisabled(this.env, this.userId).catch(() => false)

    if (!disabled) this.allowedAt = now

    return disabled
  }
}

/** Everyone on the instance with this month's usage and their limits, oldest account first. */
export async function listPeople(db: D1Database, now: number): Promise<Person[]> {
  const rows = await drizzle(db)
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      createdAt: user.createdAt,
      role: userRoles.role,
      turnsPerMonth: userLimits.turnsPerMonth,
      disabled: userLimits.disabled,
      turns: usageMonths.turns,
      inputTokens: usageMonths.inputTokens,
      outputTokens: usageMonths.outputTokens,
    })
    .from(user)
    .leftJoin(userRoles, eq(userRoles.userId, user.id))
    .leftJoin(userLimits, eq(userLimits.userId, user.id))
    .leftJoin(
      usageMonths,
      and(eq(usageMonths.userId, user.id), eq(usageMonths.month, monthOf(now))),
    )
    .orderBy(user.createdAt)

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    createdAt: row.createdAt.getTime(),
    turnsPerMonth: row.turnsPerMonth,
    disabled: row.disabled ?? false,
    turns: row.turns ?? 0,
    inputTokens: row.inputTokens ?? 0,
    outputTokens: row.outputTokens ?? 0,
  }))
}

/** Sets a user's monthly turn cap (null = none) or turns them off or on. */
export async function setLimit(
  db: D1Database,
  userId: string,
  patch: { turnsPerMonth?: number | null; disabled?: boolean },
): Promise<void> {
  // Only the fields the patch names change on an existing row.
  const set: Partial<typeof userLimits.$inferInsert> = {}

  if (patch.turnsPerMonth !== undefined) set.turnsPerMonth = patch.turnsPerMonth

  if (patch.disabled !== undefined) set.disabled = patch.disabled

  await drizzle(db)
    .insert(userLimits)
    .values({
      userId,
      turnsPerMonth: patch.turnsPerMonth ?? null,
      disabled: patch.disabled ?? false,
    })
    .onConflictDoUpdate({
      target: userLimits.userId,
      set,
    })
}
