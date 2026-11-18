import { eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { user } from "../database/d1/auth"
import { type AuthEnv, getOpenSignUpAuth } from "./better-auth"

/** How many times one address may try the door before it is refused for the rest of the hour. */
const ADDRESS_ATTEMPTS = 5
const ADDRESS_ATTEMPT_SECONDS = 60 * 60

/** The most accounts the door will ever create, so one leaked code cannot mint a population. */
const ACCOUNTS_MAX = 50

/** The bindings the door needs: auth's own, plus the counter's namespace. */
export interface BetaEnv extends AuthEnv {
  OAUTH_KV: KVNamespace
}

/** Whether an account already holds this address, matched the way the door writes it. */
export async function betaAccountExists(db: D1Database, email: string): Promise<boolean> {
  const [row] = await drizzle(db)
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email))
    .limit(1)

  return row !== undefined
}

/** How many accounts exist at all, which is what the door's cap counts. */
async function accountCount(db: D1Database): Promise<number> {
  const [row] = await drizzle(db)
    .select({ total: sql<number>`count(*)` })
    .from(user)

  return row?.total ?? 0
}

/**
 * Counts one attempt for this address and says whether it is still allowed. A counter in `OAUTH_KV`
 * rather than D1: the door is a convenience gate and does not need a table or a migration, and a
 * lost increment under a race only makes the cap slightly generous.
 */
export async function betaAttemptAllowed(
  env: Pick<BetaEnv, "OAUTH_KV">,
  email: string,
): Promise<boolean> {
  const key = `beta-door:${email}`
  const attempts = Number((await env.OAUTH_KV.get(key)) ?? "0")

  if (attempts >= ADDRESS_ATTEMPTS) return false

  await env.OAUTH_KV.put(key, String(attempts + 1), { expirationTtl: ADDRESS_ATTEMPT_SECONDS })

  return true
}

/** Why the door refused to create an account. */
export type BetaRefusal = "exists" | "attempts" | "full"

/**
 * Creates one beta account and returns the sign-up response, whose cookie is the new session.
 *
 * The password is 32 random bytes that nobody, including this code, ever sees again. The door
 * creates accounts; it never opens one, so holding the access code is not a way into somebody
 * else's account.
 */
export async function createBetaAccount(
  env: BetaEnv,
  input: { email: string; name: string },
): Promise<{ created: Response } | { refused: BetaRefusal }> {
  if (!(await betaAttemptAllowed(env, input.email))) return { refused: "attempts" }

  if (await betaAccountExists(env.DB, input.email)) return { refused: "exists" }

  if ((await accountCount(env.DB)) >= ACCOUNTS_MAX) return { refused: "full" }

  const password = btoa(String.fromCodePoint(...crypto.getRandomValues(new Uint8Array(32))))
  const created = await getOpenSignUpAuth(env).api.signUpEmail({
    body: { email: input.email, password, name: input.name },
    asResponse: true,
  })

  if (!created.ok) return { refused: "exists" }

  return { created }
}
