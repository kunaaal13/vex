import { decideSignUp } from "@vex/core/auth/sign-up-policy"
import { hasKey, isNonEmptyString, isUndefined } from "@vex/core/utils/guards"
import { secretsMatch } from "@vex/core/utils/hash"
import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { APIError } from "better-auth/api"
import { bearer, oneTimeToken } from "better-auth/plugins"
import { and, eq, isNull } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import * as authSchema from "../database/d1/auth"
import { invites, userRoles } from "../database/d1/membership"

/** The Worker bindings auth needs; the app's generated `Env` satisfies it. */
export interface AuthEnv {
  DB: D1Database
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  OWNER_EMAIL: string
  /** Secret used once to create the first owner with email and password. */
  OWNER_SETUP_CODE?: string
  /**
   * More origins sign-in accepts, comma-separated: a dev tunnel for testing on a phone
   * (`https://….trycloudflare.com`). Unset in production.
   */
  BETTER_AUTH_EXTRA_ORIGINS?: string
  /** Optional: "Sign in with Google" (a Google OAuth web client, not the connectors' one). */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
}

/** Google sign-in's provider settings, or none when its client isn't configured. */
function socialProviders(env: AuthEnv) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim()

  if (!clientId || !clientSecret) return {}

  return { google: { clientId, clientSecret, prompt: "select_account" as const } }
}

export type Auth = ReturnType<typeof createAuth>

const instances = new WeakMap<D1Database, Auth>()
const openInstances = new WeakMap<D1Database, Auth>()
const localInstances = new WeakMap<D1Database, Auth>()

/** One Better Auth instance per isolate, keyed by the D1 binding. */
export function getAuth(env: AuthEnv): Auth {
  const cached = instances.get(env.DB)

  if (cached) return cached

  const auth = createAuth(env, { openSignUp: false, localOwner: false })

  instances.set(env.DB, auth)

  return auth
}

/**
 * The same instance with sign-up open for members, which the policy otherwise refuses outside an
 * accepted invite. The first owner still has to prove the address with `OWNER_SETUP_CODE`, so a
 * caller that grants sign-up can never mint an owner: that is the web beta's door, whose access
 * code anyone on the beta holds.
 */
export function getOpenSignUpAuth(env: AuthEnv): Auth {
  return cachedInstance(openInstances, env, { openSignUp: true, localOwner: false })
}

/**
 * The development instance: sign-up open AND the owner bootstrap open, so a fresh checkout can
 * create its own owner. Only the route compiled out of release builds may reach it.
 */
export function getDevAuth(env: AuthEnv): Auth {
  return cachedInstance(localInstances, env, { openSignUp: true, localOwner: true })
}

function cachedInstance(
  cache: WeakMap<D1Database, Auth>,
  env: AuthEnv,
  flags: { openSignUp: boolean; localOwner: boolean },
): Auth {
  const cached = cache.get(env.DB)

  if (cached) return cached

  const auth = createAuth(env, flags)

  cache.set(env.DB, auth)

  return auth
}

/** The invite code a sign-up request carries in its JSON body as `inviteCode`. */
function inviteCodeOf(body: unknown): string | null {
  if (!hasKey(body, "inviteCode")) return null

  return isNonEmptyString(body.inviteCode) ? body.inviteCode.trim() : null
}

async function setupCodeMatches(
  actual: string | null,
  expected: string | undefined,
): Promise<boolean> {
  const code = expected?.trim()

  if (!actual || !code || code.length < 32) return false

  return secretsMatch(actual, code)
}

function createAuth(env: AuthEnv, flags: { openSignUp: boolean; localOwner: boolean }) {
  const db = drizzle(env.DB)

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    // The desktop app's pages run on `app://vex`; `app://kriyabot` is where they ran before the
    // rename, and an app built then is still signed in from there.
    trustedOrigins: [
      "app://vex",
      "app://kriyabot",
      ...(env.BETTER_AUTH_EXTRA_ORIGINS ?? "").split(",").flatMap((origin) => {
        const trimmed = origin.trim()

        return trimmed ? [trimmed] : []
      }),
    ],
    database: drizzleAdapter(db, { provider: "sqlite", schema: authSchema }),
    emailAndPassword: { enabled: true },
    socialProviders: socialProviders(env),
    // Google proves the address, so signing in with it reaches the account already on that email.
    // Vex never verifies emails itself (sign-up is invite-only), so the local check is off.
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
        requireLocalEmailVerified: false,
      },
    },
    // The desktop app sends the session as `Authorization: Bearer`; sign-in returns it in the
    // `set-auth-token` header. Google sign-in finishes in the system browser, which hands the
    // app a one-time token (`/desktop/signed-in`) that the app trades for its own session.
    plugins: [bearer(), oneTimeToken({ storeToken: "hashed", expiresIn: 3 })],
    databaseHooks: {
      user: {
        create: {
          before: async (user, context) => {
            const code = inviteCodeOf(context?.body)

            const [owner] = await db
              .select({ userId: userRoles.userId })
              .from(userRoles)
              .where(eq(userRoles.role, "owner"))
              .limit(1)

            const [invite] = code
              ? await db
                  .select({ email: invites.email, usedAt: invites.usedAt })
                  .from(invites)
                  .where(eq(invites.code, code))
                  .limit(1)
              : []

            const decision = decideSignUp({
              email: user.email,
              ownerEmail: env.OWNER_EMAIL,
              ownerExists: !isUndefined(owner),
              ownerAuthorized:
                user.emailVerified ||
                flags.localOwner ||
                (await setupCodeMatches(code, env.OWNER_SETUP_CODE)),
              invite: invite ?? null,
              accessGranted: flags.openSignUp,
            })

            if (!decision.allowed) throw new APIError("FORBIDDEN", { message: decision.reason })

            if (!decision.spendsInvite || !code) return

            // Claim atomically so two sign-ups cannot spend the same invite.
            const claimed = await db
              .update(invites)
              .set({ usedAt: new Date() })
              .where(and(eq(invites.code, code), isNull(invites.usedAt)))
              .returning({ code: invites.code })

            if (claimed.length === 0) {
              throw new APIError("FORBIDDEN", { message: "This invite was already used" })
            }
          },
          after: async (user, context) => {
            const code = inviteCodeOf(context?.body)

            const [owner] = await db
              .select({ userId: userRoles.userId })
              .from(userRoles)
              .where(eq(userRoles.role, "owner"))
              .limit(1)

            const isOwner =
              isUndefined(owner) &&
              user.email.trim().toLowerCase() === env.OWNER_EMAIL.trim().toLowerCase()

            await db
              .insert(userRoles)
              .values({ userId: user.id, role: isOwner ? "owner" : "member" })

            if (code && !isOwner) {
              await db.update(invites).set({ usedBy: user.id }).where(eq(invites.code, code))
            }
          },
        },
      },
    },
  })
}
