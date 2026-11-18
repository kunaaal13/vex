import { and, gt, inArray, lt, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { welcomeAttempts } from "../database/d1/auth"

/** How long one attempt counts against a cap. */
export const WELCOME_WINDOW_MS = 60 * 60 * 1000

/** The cap on attempts at one address, and on one caller across every address it tries. */
export const WELCOME_CAPS = { address: 10, caller: 30 } as const

/** Which cap an attempt exceeded: its address, its caller, or neither. */
export type WelcomeThrottle = "address" | "caller" | null

/** The subject an attempt is counted under; a caller is keyed by a hash, never its address. */
async function callerSubject(caller: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(caller))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"))

  return `caller:${hex.join("")}`
}

/**
 * Counts one attempt against the address and the caller, and names the cap it exceeded. The page
 * answers whether an address holds a subscription, so it is an oracle unless it is capped, and
 * every attempt it lets through spends one Whop request.
 */
export async function recordWelcomeAttempt(
  db: D1Database,
  input: { email: string; caller: string | null; caps?: Record<"address" | "caller", number> },
  now: number,
): Promise<WelcomeThrottle> {
  const caps = input.caps ?? WELCOME_CAPS
  const address = `address:${input.email.trim().toLowerCase()}`
  const caller = input.caller ? await callerSubject(input.caller) : null
  const subjects = caller ? [address, caller] : [address]
  const client = drizzle(db)

  await client.delete(welcomeAttempts).where(lt(welcomeAttempts.createdAt, now - WELCOME_WINDOW_MS))
  await client
    .insert(welcomeAttempts)
    .values(subjects.map((subject) => ({ subject, createdAt: now })))

  const counts = await client
    .select({ subject: welcomeAttempts.subject, attempts: sql<number>`count(*)` })
    .from(welcomeAttempts)
    .where(
      and(
        gt(welcomeAttempts.createdAt, now - WELCOME_WINDOW_MS),
        inArray(welcomeAttempts.subject, subjects),
      ),
    )
    .groupBy(welcomeAttempts.subject)
  const attemptsOf = (subject: string) =>
    counts.find((row) => row.subject === subject)?.attempts ?? 0

  if (attemptsOf(address) > caps.address) return "address"

  if (caller && attemptsOf(caller) > caps.caller) return "caller"

  return null
}
