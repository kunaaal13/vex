import { and, inArray, lt, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { welcomeAttempts } from "../database/d1/auth"

/** How long one attempt counts against a cap. */
export const WELCOME_WINDOW_MS = 60 * 60 * 1000

/** The cap on attempts at one address, and on one caller across every address it tries. */
export const WELCOME_CAPS = { address: 10, caller: 30 } as const

/** Which cap an attempt exceeded: its address, its caller, or neither. */
export type WelcomeThrottle = "address" | "caller" | null

const encoder = new TextEncoder()

/** The key keeps submitted addresses out of SQL values and prevents offline address matching. */
async function subjectKey(key: CryptoKey, kind: "address" | "caller", value: string) {
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`vex-welcome:${kind}:${value}`),
  )

  return `${kind}:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`
}

/**
 * Counts one attempt against the address and the caller. Every attempt it lets through
 * spends one Whop request.
 */
export async function recordWelcomeAttempt(
  db: D1Database,
  input: {
    email: string
    caller: string | null
    secret: string
    caps?: Record<"address" | "caller", number>
  },
  now: number,
): Promise<WelcomeThrottle> {
  const caps = input.caps ?? WELCOME_CAPS
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(input.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const [address, caller] = await Promise.all([
    subjectKey(key, "address", input.email.trim().toLowerCase()),
    input.caller ? subjectKey(key, "caller", input.caller) : null,
  ])
  const client = drizzle(db)
  const cutoff = now - WELCOME_WINDOW_MS
  const isFull = (subject: string, cap: number) => sql`exists (
    select 1 from ${welcomeAttempts}
    where ${welcomeAttempts.subject} = ${subject} and ${welcomeAttempts.createdAt} > ${cutoff}
    limit 1 offset ${cap - 1}
  )`
  const addressFull = isFull(address, caps.address)
  const callerFull = caller ? isFull(caller, caps.caller) : sql`0`

  // Walk the oldest insertions by primary key so a request cannot scan the whole table.
  const oldest = client
    .select({ id: welcomeAttempts.id })
    .from(welcomeAttempts)
    .orderBy(welcomeAttempts.id)
    .limit(64)

  await client
    .delete(welcomeAttempts)
    .where(and(inArray(welcomeAttempts.id, oldest), lt(welcomeAttempts.createdAt, cutoff)))

  // Check both caps in the insert so concurrent requests cannot each claim the last slot.
  const admitted = await client.all<{ subject: string }>(sql`
    insert into ${welcomeAttempts} (subject, created_at)
    select subject, ${now} from (
      select ${address} as subject union all select ${caller} where ${caller} is not null
    )
    where not ${addressFull} and not ${callerFull}
    returning subject
  `)

  if (admitted.length > 0) return null

  const [blocked] = await client.all<{ address: number }>(sql`select ${addressFull} as address`)

  return blocked?.address ? "address" : "caller"
}
