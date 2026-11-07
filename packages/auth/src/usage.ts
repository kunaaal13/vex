import { user } from "@kriyabot/database/d1/auth"
import { type Role, usageMonths, userLimits, userRoles } from "@kriyabot/database/d1/membership"
import { and, eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

/** Per-user monthly usage and the owner's limits, in D1. Effectful. */

/** A calendar month in UTC, `YYYY-MM`: usage resets when it changes. */
export const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7)

/** When the month of `now` ends (UTC), for "resets on …". */
export function monthEnd(now: number): number {
  const date = new Date(now)

  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
}

/** Why a turn may not start: the user is turned off, or used this month's turns. */
export type TurnRefusal =
  | { reason: "disabled" }
  | { reason: "cap"; cap: number; used: number; resetsAt: number }

/** What the chat says when a turn is refused: why, and what to do. */
export function refusalText(refusal: TurnRefusal): string {
  if (refusal.reason === "disabled") {
    return "Your account is turned off. Ask the owner of this Kriya to turn it back on."
  }

  const resets = new Date(refusal.resetsAt).toLocaleDateString("en", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  })

  return `You have used this month's ${refusal.cap} turns. They reset on ${resets}; ask the owner of this Kriya to raise your limit.`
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
  const orm = drizzle(db)
  const month = monthOf(now)
  const [limit] = await orm.select().from(userLimits).where(eq(userLimits.userId, userId)).limit(1)

  if (limit?.disabled) return { reason: "disabled" }

  const [usage] = await orm
    .select({ turns: usageMonths.turns })
    .from(usageMonths)
    .where(and(eq(usageMonths.userId, userId), eq(usageMonths.month, month)))
    .limit(1)
  const used = usage?.turns ?? 0
  const cap = limit?.turnsPerMonth ?? null

  if (cap !== null && used >= cap) return { reason: "cap", cap, used, resetsAt: monthEnd(now) }

  await orm
    .insert(usageMonths)
    .values({ userId, month, turns: 1 })
    .onConflictDoUpdate({
      target: [usageMonths.userId, usageMonths.month],
      set: { turns: sql`${usageMonths.turns} + 1` },
    })

  return null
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

/** Whether the owner turned this user off. */
export async function isDisabled(db: D1Database, userId: string): Promise<boolean> {
  const [row] = await drizzle(db)
    .select({ disabled: userLimits.disabled })
    .from(userLimits)
    .where(eq(userLimits.userId, userId))
    .limit(1)

  return row?.disabled ?? false
}

/** One person on the instance, as the People page shows them. */
export interface Person {
  id: string
  name: string
  email: string
  role: Role | null
  createdAt: number
  turnsPerMonth: number | null
  disabled: boolean
  turns: number
  inputTokens: number
  outputTokens: number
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
  await drizzle(db)
    .insert(userLimits)
    .values({
      userId,
      turnsPerMonth: patch.turnsPerMonth ?? null,
      disabled: patch.disabled ?? false,
    })
    .onConflictDoUpdate({
      target: userLimits.userId,
      set: {
        ...(patch.turnsPerMonth === undefined ? {} : { turnsPerMonth: patch.turnsPerMonth }),
        ...(patch.disabled === undefined ? {} : { disabled: patch.disabled }),
      },
    })
}
