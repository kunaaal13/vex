import { decideAccount } from "@vex/core/auth/account-policy"
import { isInteger } from "@vex/core/utils/guards"
import { WorkOS, type User } from "@workos-inc/node/worker"
import { and, eq, gt, isNull, or, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"
import { z } from "zod"

import {
  type PosthogEnv,
  posthogEnabled,
  trackBuyerInvite,
  trackSignIn,
} from "../analytics/posthog"
import {
  accountUsageAuthority,
  AccountUsageBlocked,
  AccountUsageUnavailable,
} from "../database/account-usage-routing"
import { user, whopBuyers, workosRevocations, workosSessions } from "../database/d1/auth"
import { userLimits, userRoles } from "../database/d1/membership"
import {
  type BuyerEnv,
  buyerAccessLive,
  buyerGrantLive,
  buyerInvite,
  claimBuyerGrant,
  claimBuyerInvite,
  recordBuyerInvite,
  reserveBuyerInvite,
} from "../entitlement/buyer-access"
import type { WhopPurchase } from "../entitlement/whop"
import { singleFlight } from "../lib/single-flight"
import { roleOf } from "./accounts"
import {
  HANDOFF_TOKEN_SECONDS,
  handoffChallenge,
  isHandoffNonce,
  newHandoffSecret,
} from "./desktop-handoff"

/** The Worker bindings WorkOS sign-in needs; the app's generated `Env` satisfies it. */
export interface WorkosEnv extends BuyerEnv, PosthogEnv {
  /** The first account, created for this address once; also an allowed API origin. */
  OWNER_EMAIL: string
  /** The Worker's own origin: redirect targets, cookies and absolute links. */
  VEX_ORIGIN: string
  WORKOS_CLIENT_ID: string
  WORKOS_API_KEY: string
  /** Seals the AuthKit session and signs the login state cookie: 32+ characters. */
  WORKOS_COOKIE_PASSWORD: string
  WORKOS_WEBHOOK_SECRET?: string
  /** A dedicated WorkOS user used only as the issuer of paid invitations. */
  WHOP_WORKOS_INVITER_ID?: string
  USER_HUB?: {
    getByName(userId: string): {
      disconnectAccount(): Promise<void>
      disconnectSessions(tokenHash: string): Promise<void>
    }
  }
  /** The WorkOS emulator's loopback port; local HTTP development with a test key only. */
  WORKOS_DEV_PORT?: string
}

/** The browser credential's name and longest life. */
export const WORKOS_SESSION_COOKIE = "vex_session"
export const WORKOS_SESSION_SECONDS = 7 * 24 * 60 * 60

/** Frees expired credentials and old revocation markers while keeping sign-in writes short. */
export async function pruneWorkosState(db: D1Database, now: number) {
  const limit = 500
  const cutoff = now - WORKOS_SESSION_SECONDS * 1000
  const statements = [
    db
      .prepare(`DELETE FROM workos_sessions WHERE token_hash IN (
        SELECT token_hash FROM workos_sessions WHERE expires_at < ? ORDER BY expires_at LIMIT ?
      )`)
      .bind(now, limit),
    db
      .prepare(`DELETE FROM workos_sessions WHERE token_hash IN (
        SELECT token_hash FROM workos_sessions WHERE redeem_by < ? ORDER BY redeem_by LIMIT ?
      )`)
      .bind(now, limit),
    db
      .prepare(`DELETE FROM workos_revocations WHERE rowid IN (
        SELECT rowid FROM workos_revocations WHERE revoked_at < ? ORDER BY rowid LIMIT ?
      )`)
      .bind(cutoff, limit),
  ]

  for (let batch = 0; batch < 30; batch++) {
    const results = await db.batch(statements)

    if (results.every(({ meta }) => meta.changes < limit)) return
  }
}

/** A provider failure that a retry can fix. Callers keep whatever credential the client held. */
export class WorkosUnavailable extends Error {
  constructor(message = "Sign-in is temporarily unavailable. Try again.") {
    super(message)
    this.name = "WorkosUnavailable"
  }
}

/** A temporary billing failure keeps the existing credential and asks the caller to retry. */
function checkedBuyerAccess(live: boolean | null): boolean {
  if (live === null) throw new WorkosUnavailable("Payment verification is unavailable. Try again.")

  return live
}

async function accountAuthority(env: WorkosEnv, userId: string): Promise<D1Database | null> {
  try {
    return await accountUsageAuthority(env, userId)
  } catch (cause) {
    if (cause instanceof AccountUsageUnavailable) throw new WorkosUnavailable()

    throw cause
  }
}

async function accountBillingAllowed(access: Promise<boolean | null>): Promise<boolean> {
  try {
    return checkedBuyerAccess(await access)
  } catch (cause) {
    if (cause instanceof AccountUsageBlocked) return false

    if (cause instanceof AccountUsageUnavailable) throw new WorkosUnavailable()

    throw cause
  }
}

async function accountAllowed(env: WorkosEnv, userId: string, authority: D1Database | null) {
  if (!authority) return false

  const limited = await drizzle(authority)
    .select()
    .from(userLimits)
    .where(eq(userLimits.userId, userId))
    .get()

  if (limited?.disabled) return false

  return accountBillingAllowed(buyerAccessLive(env, userId))
}

/** The secret that seals session data and signs login state; a short one is a misconfiguration. */
export function workosCookiePassword(env: WorkosEnv): string {
  const password = env.WORKOS_COOKIE_PASSWORD

  if (!password || password.length < 32) throw new WorkosUnavailable()

  return password
}

const clients = new WeakMap<D1Database, WorkOS>()

/** The server-side AuthKit client for this Worker, optionally against the local emulator. */
export function workosClient(env: WorkosEnv): WorkOS {
  const cached = clients.get(env.DB)

  if (cached) return cached

  const { WORKOS_API_KEY, WORKOS_CLIENT_ID } = env

  if (!WORKOS_CLIENT_ID || !WORKOS_API_KEY) throw new WorkosUnavailable()

  workosCookiePassword(env)

  const port = Number(env.WORKOS_DEV_PORT)
  const origin = new URL(env.VEX_ORIGIN)
  const loopback =
    origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname)
  const emulator =
    loopback &&
    isInteger(port) &&
    port > 0 &&
    port <= 65535 &&
    WORKOS_API_KEY.startsWith("sk_test_")

  if (env.WORKOS_DEV_PORT && !emulator) throw new WorkosUnavailable()

  const client = emulator
    ? new WorkOS(WORKOS_API_KEY, {
        clientId: WORKOS_CLIENT_ID,
        apiHostname: "localhost",
        port,
        https: false,
      })
    : new WorkOS(WORKOS_API_KEY, {
        clientId: WORKOS_CLIENT_ID,
        issuer: [
          "https://api.workos.com/",
          `https://api.workos.com/user_management/${WORKOS_CLIENT_ID}`,
        ],
        timeout: 5_000,
        maxRetries: 1,
      })

  clients.set(env.DB, client)

  return client
}

/** Issue a user-only WorkOS widget token for the signed-in Vex account. */
export async function securityWidgetToken(env: WorkosEnv, userId: string): Promise<string> {
  const account = await drizzle(env.DB)
    .select({ workosUserId: user.workosUserId })
    .from(user)
    .where(eq(user.id, userId))
    .get()

  if (!account?.workosUserId || !env.WORKOS_API_KEY) throw new WorkosUnavailable()

  const response = await fetch("https://api.workos.com/widgets/token", {
    method: "POST",
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${env.WORKOS_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ user_id: account.workosUserId }),
    signal: AbortSignal.timeout(5_000),
  }).catch(() => {
    throw new WorkosUnavailable("Security settings are temporarily unavailable. Try again.")
  })

  if (!response.ok)
    throw new WorkosUnavailable("Security settings are temporarily unavailable. Try again.")

  const result = z
    .object({ token: z.string().min(1) })
    .safeParse(await response.json().catch(() => null))

  if (!result.success)
    throw new WorkosUnavailable("Security settings are temporarily unavailable. Try again.")

  return result.data.token
}

/**
 * The verified access-token claims. A token that does not verify is null, a refusal; a provider
 * failure while fetching its keys is a retry, never a refusal.
 */
async function verifiedClaims(client: WorkOS, accessToken: string) {
  return client.userManagement.verifyAccessToken(accessToken).catch(() => {
    throw new WorkosUnavailable()
  })
}

/**
 * Whether this identity accepted an application-wide invitation for its own address. The accepted
 * user id is checked, not the address, so a different identity cannot ride someone else's invite.
 */
async function acceptedInvitations(env: WorkosEnv, profile: User) {
  const email = profile.email.trim().toLowerCase()
  const listed = await workosClient(env)
    .userManagement.listInvitations({ email, limit: 100 })
    .catch(() => {
      throw new WorkosUnavailable()
    })

  return listed.data.flatMap((invite) =>
    invite.state === "accepted" &&
    !invite.organizationId &&
    invite.acceptedUserId === profile.id &&
    invite.email.trim().toLowerCase() === email
      ? [invite]
      : [],
  )
}

/** The Vex user a WorkOS identity signs in as, or null when the address is not allowed in. */
export async function accountFor(env: WorkosEnv, profile: User): Promise<string | null> {
  const db = drizzle(env.DB)
  const email = profile.email.trim().toLowerCase()
  const [linked, unclaimed, owner] = await Promise.all([
    db.select({ id: user.id }).from(user).where(eq(user.workosUserId, profile.id)).get(),
    db
      .select({ id: user.id, workosUserId: user.workosUserId })
      .from(user)
      .where(sql`lower(${user.email}) = ${email}`)
      .get(),
    db
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .where(eq(userRoles.role, "owner"))
      .get(),
  ])
  const facts = {
    emailVerified: profile.emailVerified,
    linkedUserId: linked?.id ?? null,
    unclaimedUserId: unclaimed && !unclaimed.workosUserId ? unclaimed.id : null,
    claimedUserId: unclaimed?.workosUserId ? unclaimed.id : null,
    externalId: profile.externalId ?? null,
    ownerExists: Boolean(owner),
    ownerEmail: email === env.OWNER_EMAIL.trim().toLowerCase(),
  }
  // The owner bootstrap needs no invitation; every other new account does.
  const checksInvite =
    !facts.linkedUserId &&
    !facts.unclaimedUserId &&
    !facts.externalId &&
    !(facts.ownerEmail && !facts.ownerExists)
  const accepted = checksInvite ? await acceptedInvitations(env, profile) : []
  const pending = accepted.length > 0 ? await buyerInvite(env.DB, email) : undefined

  const isPaidInvite = (invite: (typeof accepted)[number]) =>
    invite.id === pending?.invitationId ||
    Boolean(env.WHOP_WORKOS_INVITER_ID && invite.inviterUserId === env.WHOP_WORKOS_INVITER_ID)
  const issued = accepted.every(isPaidInvite) ? accepted[0] : undefined

  if (issued) {
    if (!pending) throw new WorkosUnavailable()

    // The provider’s dedicated issuer proves this invite’s source even if recording its id failed.
    if (!pending.invitationId) {
      await recordBuyerInvite(env.DB, email, pending.checkedAt, issued.id)
    } else if (pending.invitationId !== issued.id) {
      return null
    }

    const live = await buyerGrantLive(env, pending, true)

    if (!checkedBuyerAccess(live)) return null
  }

  const decision = decideAccount({ ...facts, invited: accepted.length > 0 })

  if (decision.action === "use") return decision.userId

  if (decision.action === "link") {
    // The imported account is the buyer: a purchase grant follows the Vex id, not the WorkOS one.
    const grant = await buyerInvite(env.DB, email)

    if (grant) {
      const claimed = await claimBuyerGrant(env.DB, email, decision.userId)

      if (!claimed) return null
    }

    const linkedExisting = await db
      .update(user)
      .set({ workosUserId: profile.id, emailVerified: true })
      .where(
        and(
          eq(user.id, decision.userId),
          or(isNull(user.workosUserId), eq(user.workosUserId, profile.id)),
        ),
      )
      .returning({ id: user.id })
      .get()

    return linkedExisting?.id ?? null
  }

  if (decision.action === "create") {
    if (issued) {
      const claimed = await claimBuyerInvite(env.DB, issued.id, profile.id)

      if (!claimed) return null
    }

    // The WorkOS id is the new account's id, so two first sign-ins share one Vex account.
    await db.batch([
      db
        .insert(user)
        .values({
          id: profile.id,
          workosUserId: profile.id,
          email,
          name: profile.name?.trim() || email,
          emailVerified: true,
          onboarding: "pending",
        })
        .onConflictDoNothing({ target: user.workosUserId }),
      db
        .insert(userRoles)
        .values({ userId: profile.id, role: decision.role })
        .onConflictDoNothing({ target: userRoles.userId }),
    ])

    return profile.id
  }

  return null
}

/**
 * Exchange a verified auth code for a Vex credential: a browser session, or a pending ticket the
 * desktop app redeems with its verifier.
 */
export async function startWorkosSession(
  env: WorkosEnv,
  input: {
    code: string
    codeVerifier: string
    challenge?: string | undefined
    analyticsSession?: string | undefined
  },
  defer?: (promise: Promise<void>) => void,
): Promise<string | null> {
  const client = workosClient(env)
  const response = await client.userManagement
    .authenticateWithCode({
      code: input.code,
      codeVerifier: input.codeVerifier,
      session: { sealSession: true, cookiePassword: workosCookiePassword(env) },
    })
    .catch((error: unknown) => {
      if (error instanceof Error && error.name === "OauthException") return null

      throw new WorkosUnavailable()
    })

  if (!response) return null

  const claims = await verifiedClaims(client, response.accessToken)

  if (
    !response.sealedSession ||
    response.impersonator ||
    !claims ||
    claims.sub !== response.user.id
  )
    return null

  const userId = await accountFor(env, response.user)

  if (!userId) return null

  const db = drizzle(env.DB)
  const authority = await accountAuthority(env, userId)

  if (!(await accountAllowed(env, userId, authority))) return null

  const token = newHandoffSecret()
  const tokenHash = await handoffChallenge(token)
  const now = Date.now()

  // One statement, so a revocation that landed while the code was being exchanged still wins.
  const issued = await db.run(sql`
    insert into workos_sessions
      (token_hash, user_id, workos_session_id, sealed_session, access_expires_at, expires_at,
       challenge, redeem_by)
    select ${tokenHash}, ${userId}, ${claims.sid}, ${response.sealedSession},
      ${claims.exp * 1000}, ${now + WORKOS_SESSION_SECONDS * 1000}, ${input.challenge ?? null},
      ${input.challenge ? now + HANDOFF_TOKEN_SECONDS * 1000 : null}
    where not exists (
      select 1 from workos_revocations
      where workos_id in (${claims.sid}, ${claims.sub}, ${userId})
    )
  `)

  if (issued.meta.changes === 0) return null

  if (env.ACCOUNT_USAGE_SHARDS) {
    try {
      const latest = await accountAuthority(env, userId)
      const allowed = await accountAllowed(env, userId, latest)
      const credential = await db
        .select({ tokenHash: workosSessions.tokenHash })
        .from(workosSessions)
        .where(
          and(eq(workosSessions.tokenHash, tokenHash), gt(workosSessions.expiresAt, Date.now())),
        )
        .get()

      if (!allowed || !credential) {
        await db.delete(workosSessions).where(eq(workosSessions.tokenHash, tokenHash))

        return null
      }
    } catch (error) {
      await db.delete(workosSessions).where(eq(workosSessions.tokenHash, tokenHash))

      throw error
    }
  }

  if (!input.challenge && posthogEnabled(env)) {
    const verifiedEmail = response.user.emailVerified ? response.user.email : undefined

    defer?.(
      trackSignIn(env, {
        userId,
        verifiedEmail,
        sessionId: input.analyticsSession,
        at: now,
        surface: "web",
      }),
    )
  }

  return token
}

/** Replace a verifier-bound desktop ticket with its session credential, once. */
export async function redeemWorkosHandoff(
  env: WorkosEnv,
  input: { ticket: string; verifier: string },
  defer?: (promise: Promise<void>) => void,
): Promise<string | null> {
  const token = newHandoffSecret()
  const [ticketHash, challenge, tokenHash] = await Promise.all([
    handoffChallenge(input.ticket),
    handoffChallenge(input.verifier),
    handoffChallenge(token),
  ])
  const now = Date.now()

  const db = drizzle(env.DB)
  const ticket = await db
    .select({ userId: workosSessions.userId, buyer: whopBuyers.userId })
    .from(workosSessions)
    .leftJoin(whopBuyers, eq(whopBuyers.userId, workosSessions.userId))
    .where(
      and(
        eq(workosSessions.tokenHash, ticketHash),
        eq(workosSessions.challenge, challenge),
        gt(workosSessions.redeemBy, now),
        gt(workosSessions.expiresAt, now),
      ),
    )
    .get()

  if (!ticket) return null

  const authority = await accountAuthority(env, ticket.userId)

  if (!authority) return null

  if (authority !== env.DB && !(await accountAllowed(env, ticket.userId, authority))) return null

  if (authority === env.DB && ticket.buyer) {
    const billingLive = await accountBillingAllowed(buyerAccessLive(env, ticket.userId))

    if (!billingLive) return null
  }

  const redeemedAt = Date.now()
  const conditions = [
    eq(workosSessions.tokenHash, ticketHash),
    eq(workosSessions.userId, ticket.userId),
    eq(workosSessions.challenge, challenge),
    gt(workosSessions.redeemBy, redeemedAt),
    gt(workosSessions.expiresAt, redeemedAt),
  ]

  if (authority === env.DB) {
    conditions.push(
      sql`not exists (select 1 from ${userLimits} where ${userLimits.userId} = ${workosSessions.userId} and ${userLimits.disabled} = 1)`,
      sql`not exists (select 1 from ${whopBuyers} where ${whopBuyers.userId} = ${workosSessions.userId} and ${whopBuyers.paidUntil} <= ${redeemedAt})`,
    )
  }

  const redeemed = await db
    .update(workosSessions)
    .set({ tokenHash, challenge: null, redeemBy: null })
    .where(and(...conditions))
    .returning({ userId: workosSessions.userId })
    .get()

  if (!redeemed) return null

  if (env.ACCOUNT_USAGE_SHARDS) {
    try {
      // Re-resolve after the CAS: a migration or policy change must fail closed.
      const latest = await accountAuthority(env, redeemed.userId)
      const allowed = await accountAllowed(env, redeemed.userId, latest)
      const live = await accountSessionRow(env, redeemed.userId, tokenHash)

      if (!allowed || !live) {
        await db.delete(workosSessions).where(eq(workosSessions.tokenHash, tokenHash))

        return null
      }
    } catch (error) {
      await db.delete(workosSessions).where(eq(workosSessions.tokenHash, tokenHash))

      throw error
    }
  }

  if (posthogEnabled(env)) defer?.(trackDesktopSignIn(env, redeemed.userId, redeemedAt))

  return token
}

async function trackDesktopSignIn(env: WorkosEnv, userId: string, at: number): Promise<void> {
  try {
    const verified = await drizzle(env.DB)
      .select({ email: user.email })
      .from(user)
      .where(and(eq(user.id, userId), eq(user.emailVerified, true)))
      .get()

    await trackSignIn(env, { userId, verifiedEmail: verified?.email, at, surface: "desktop" })
  } catch {
    console.warn("posthog could not link desktop sign-in")
  }
}

async function tokenHashOf(request: Request): Promise<string | null> {
  const authorization = request.headers.get("Authorization")
  const cookie = request.headers.get("Cookie")?.match(/(?:^|;\s*)vex_session=([^;]+)/)?.[1]
  const token = /^Bearer (\S+)$/i.exec(authorization ?? "")?.[1] ?? cookie

  return isHandoffNonce(token) ? handoffChallenge(token) : null
}

async function coreSessionFor(env: WorkosEnv, tokenHash: string) {
  return drizzle(env.DB)
    .select({
      session: workosSessions,
      grant: whopBuyers,
      id: user.id,
      email: user.email,
      name: user.name,
      onboarding: user.onboarding,
      workosUserId: user.workosUserId,
    })
    .from(workosSessions)
    .innerJoin(user, eq(user.id, workosSessions.userId))
    .leftJoin(userLimits, eq(user.id, userLimits.userId))
    .leftJoin(whopBuyers, eq(whopBuyers.userId, user.id))
    .where(
      and(
        eq(workosSessions.tokenHash, tokenHash),
        gt(workosSessions.expiresAt, Date.now()),
        isNull(workosSessions.redeemBy),
        or(isNull(userLimits.disabled), eq(userLimits.disabled, false)),
      ),
    )
    .get()
}

async function sessionFor(env: WorkosEnv, tokenHash: string) {
  if (!env.ACCOUNT_USAGE_SHARDS) return coreSessionFor(env, tokenHash)

  const db = drizzle(env.DB)
  const base = await db
    .select({
      session: workosSessions,
      id: user.id,
      email: user.email,
      name: user.name,
      onboarding: user.onboarding,
      workosUserId: user.workosUserId,
    })
    .from(workosSessions)
    .innerJoin(user, eq(user.id, workosSessions.userId))
    .where(
      and(
        eq(workosSessions.tokenHash, tokenHash),
        gt(workosSessions.expiresAt, Date.now()),
        isNull(workosSessions.redeemBy),
      ),
    )
    .get()

  if (!base) return null

  const authority = await accountAuthority(env, base.id)

  if (!authority) return null

  if (authority === env.DB) return coreSessionFor(env, tokenHash)

  const policy = await drizzle(authority)
    .select({ disabled: userLimits.disabled })
    .from(userLimits)
    .where(eq(userLimits.userId, base.id))
    .get()

  if (policy?.disabled) return null

  const grant = await drizzle(authority)
    .select()
    .from(whopBuyers)
    .where(eq(whopBuyers.userId, base.id))
    .get()
  // Sign-out and revocation can delete the credential while the authority is queried.
  const stillLive = await accountSessionRow(env, base.id, tokenHash)

  if (!stillLive) return null

  return { ...base, grant: grant ?? null }
}

type Current = NonNullable<Awaited<ReturnType<typeof sessionFor>>>

// WorkOS rotates the refresh token, so a second refresh of the same sealed session fails as ended.
// Requests in one isolate that find it expired together share the first refresh instead of racing
// it: the loser's delete could land before the winner's write and sign the user out.
const sessionRefresh = singleFlight<Awaited<ReturnType<typeof refreshSessionOnce>>>()

/** Refresh the sealed WorkOS session behind a Vex credential, or drop it when it ended. */
function refreshSession(env: WorkosEnv, current: Current) {
  const { tokenHash, sealedSession } = current.session

  return sessionRefresh(`${tokenHash}:${sealedSession}`, () => refreshSessionOnce(env, current))
}

async function refreshSessionOnce(env: WorkosEnv, current: Current) {
  const { session } = current
  const client = workosClient(env)
  const sealed = client.userManagement.loadSealedSession({
    sessionData: session.sealedSession,
    cookiePassword: workosCookiePassword(env),
  })
  const result = await sealed.refresh().catch(() => {
    throw new WorkosUnavailable()
  })
  const db = drizzle(env.DB)
  const unchanged = and(
    eq(workosSessions.tokenHash, session.tokenHash),
    eq(workosSessions.sealedSession, session.sealedSession),
  )

  if (!result.authenticated) {
    if (result.retryable) throw new WorkosUnavailable()

    const deleted = await db
      .delete(workosSessions)
      .where(unchanged)
      .returning({ tokenHash: workosSessions.tokenHash })
      .get()

    if (deleted) {
      await env.USER_HUB?.getByName(current.id)
        .disconnectSessions(deleted.tokenHash)
        .catch(() => {
          console.error("Could not disconnect an ended session")
        })

      return null
    }

    // The delete matched only the unchanged row, so a miss means another isolate refreshed (or
    // signed out) first; re-read it rather than signing the user out.
    return sessionFor(env, session.tokenHash)
  }

  if (!result.sealedSession || !result.session) throw new WorkosUnavailable()

  const claims = await verifiedClaims(client, result.session.accessToken)

  if (!claims || claims.sub !== current.workosUserId || claims.sid !== session.workosSessionId) {
    throw new WorkosUnavailable()
  }

  await db
    .update(workosSessions)
    .set({ sealedSession: result.sealedSession, accessExpiresAt: claims.exp * 1000 })
    .where(unchanged)

  return sessionFor(env, session.tokenHash)
}

/** The signed-in user, as routes, sockets and the desktop shell see them. */
export interface Identity {
  id: string
  email: string
  name: string
  onboarding?: (typeof user.$inferSelect)["onboarding"]
}

/** Close live clients and stop outstanding work after an access check denies the account. */
export async function disconnectBlockedAccount(env: WorkosEnv, userId: string): Promise<void> {
  await env.USER_HUB?.getByName(userId)
    .disconnectAccount()
    .catch(() => {
      console.error("Could not disconnect a blocked account")
    })
}

/**
 * The user behind a browser cookie or a desktop bearer token, or null when no credential is
 * presented, it expired, WorkOS revoked it, or the owner turned the account off.
 */
export async function identify(request: Request, env: WorkosEnv): Promise<Identity | null> {
  const session = await identifySession(request, env)

  return session?.identity ?? null
}

/** Authenticate an upgrade and return the hash that binds its socket to this exact session. */
export async function identifySession(request: Request, env: WorkosEnv) {
  const tokenHash = await tokenHashOf(request)

  if (!tokenHash) return null

  return identifySessionHash(env, tokenHash)
}

/** Server-only homepage routing check. The hint cannot authenticate a browser or API request. */
export async function landingSessionActive(env: WorkosEnv, hint: string): Promise<boolean> {
  if (!isHandoffNonce(hint)) return false

  return Boolean(await identifySessionHash(env, hint))
}

async function identifySessionHash(env: WorkosEnv, tokenHash: string) {
  const current = await sessionFor(env, tokenHash)

  if (!current?.workosUserId) return null

  const active =
    current.session.accessExpiresAt > Date.now() ? current : await refreshSession(env, current)

  if (!active || active.session.accessExpiresAt <= Date.now()) return null

  const billingLive = active.grant
    ? await accountBillingAllowed(buyerGrantLive(env, active.grant, false))
    : true

  if (!billingLive) {
    // This is a Worker ingress, so it can close already open Durable Object sockets safely.
    await env.USER_HUB?.getByName(active.id)
      .disconnectAccount()
      .catch(() => {
        console.error("Could not disconnect a blocked buyer")
      })

    return null
  }

  if (env.ACCOUNT_USAGE_SHARDS) {
    // A provider check can outlive a policy change, sign-out or revocation.
    const authority = await accountAuthority(env, active.id)

    if (!authority) return null

    const limited = await drizzle(authority)
      .select()
      .from(userLimits)
      .where(eq(userLimits.userId, active.id))
      .get()
    const live = await accountSessionRow(env, active.id, tokenHash)

    if (limited?.disabled || !live || live.accessExpiresAt <= Date.now()) return null
  }

  const identity: Identity = {
    id: active.id,
    email: active.email,
    name: active.name,
    onboarding: active.onboarding,
  }

  return {
    identity,
    tokenHash,
    expiresAt: Math.min(active.session.expiresAt, active.session.accessExpiresAt),
    sessionExpiresAt: active.session.expiresAt,
  }
}

/**
 * End the session here and, best effort, at WorkOS. The local credential goes first so a provider
 * outage cannot keep a signed-out device signed in; if the revocation call fails, the WorkOS
 * session is left to expire on its own and nothing here can resurrect it.
 */
export async function signOutWorkos(request: Request, env: WorkosEnv) {
  const tokenHash = await tokenHashOf(request)

  if (!tokenHash) return null

  const row = await drizzle(env.DB)
    .select()
    .from(workosSessions)
    .where(and(eq(workosSessions.tokenHash, tokenHash), isNull(workosSessions.redeemBy)))
    .get()

  if (!row) return null

  await revokeWorkosSessions(env, row.workosSessionId)

  await revokeAtProvider(env, row.workosSessionId)

  return { userId: row.userId }
}

/** Revoke a session at WorkOS, or say so and carry on: the local credential is already gone. */
async function revokeAtProvider(env: WorkosEnv, sessionId: string) {
  try {
    await workosClient(env).userManagement.revokeSession({ sessionId })
  } catch {
    console.error("workos sign-out: local session ended, provider revocation failed")
  }
}

/** Drop local credentials after sign-out or a signed WorkOS revocation event. */
export async function revokeWorkosSessions(env: WorkosEnv, sessionId: string): Promise<void> {
  const db = drizzle(env.DB)

  // The id is recorded first, so a callback still exchanging its code cannot mint a new row.
  await db
    .insert(workosRevocations)
    .values({ workosId: sessionId, kind: "session", revokedAt: Date.now() })
    .onConflictDoNothing()
  await db.delete(workosSessions).where(eq(workosSessions.workosSessionId, sessionId))
}

/** Record a deleted WorkOS identity before looking up its local account. */
export async function revokeWorkosUserSessions(
  env: WorkosEnv,
  workosUserId: string,
): Promise<string | null> {
  const db = drizzle(env.DB)

  await db
    .insert(workosRevocations)
    .values({ workosId: workosUserId, kind: "user", revokedAt: Date.now() })
    .onConflictDoNothing()

  const userId = await vexUserIdForWorkos(env, workosUserId)

  if (userId) await db.delete(workosSessions).where(eq(workosSessions.userId, userId))

  return userId
}

/**
 * Whether the exact credential that opened a socket still belongs to its account and is live.
 */
export async function accountSessionLive(
  env: WorkosEnv,
  userId: string,
  tokenHash: string,
): Promise<boolean> {
  return (await accountSessionAccess(env, userId, tokenHash)) === "open"
}

/** Whether this session has current WorkOS access, needs renewal, or has ended. */
export async function accountSessionAccess(
  env: WorkosEnv,
  userId: string,
  tokenHash: string,
): Promise<"open" | "renew" | "ended"> {
  const live = await accountSessionRow(env, userId, tokenHash)

  if (!live) return "ended"

  return live.accessExpiresAt > Date.now() ? "open" : "renew"
}

/** A background alert can outlive the short WorkOS access token, up to local session expiry. */
export async function accountSessionCanNotify(
  env: Pick<WorkosEnv, "DB">,
  userId: string,
  tokenHash: string,
): Promise<boolean> {
  return Boolean(await accountSessionRow(env, userId, tokenHash))
}

function accountSessionRow(env: Pick<WorkosEnv, "DB">, userId: string, tokenHash: string) {
  return drizzle(env.DB)
    .select({ accessExpiresAt: workosSessions.accessExpiresAt })
    .from(workosSessions)
    .where(
      and(
        eq(workosSessions.tokenHash, tokenHash),
        eq(workosSessions.userId, userId),
        gt(workosSessions.expiresAt, Date.now()),
        isNull(workosSessions.redeemBy),
      ),
    )
    .get()
}

/** The Vex user a signed WorkOS event refers to, or null when this environment never linked it. */
export async function vexUserIdForWorkos(env: WorkosEnv, workosUserId: string) {
  const match = await drizzle(env.DB)
    .select({ id: user.id })
    .from(user)
    .where(eq(user.workosUserId, workosUserId))
    .get()

  return match?.id ?? null
}

/** The WorkOS calls an invitation makes, named so a test can answer in their place. */
export interface InvitationClient {
  listUsers(input: {
    email: string
    limit: number
  }): Promise<{ data: Pick<User, "id" | "email">[] }>
  listInvitations(input: {
    email: string
    limit: number
  }): Promise<{ data: { organizationId: string | null; state: string }[] }>
  sendInvitation(input: { email: string }): Promise<unknown>
}

/** One invitation per address: asking twice must not mail twice or stack up codes. */
async function inviteOnce(
  client: InvitationClient,
  address: string,
  signal?: AbortSignal,
  canSend?: () => Promise<boolean>,
): Promise<boolean> {
  // Any pending invitation suppresses a resend, so the question is about the set, not the newest.
  const open = await client.listInvitations({ email: address, limit: 100 }).catch(() => {
    throw new WorkosUnavailable()
  })

  signal?.throwIfAborted()

  if (open.data.some((invite) => invite.state === "pending" && !invite.organizationId)) return true

  if (canSend) {
    const allowed = await canSend()

    signal?.throwIfAborted()

    if (!allowed) return false
  }

  await client.sendInvitation({ email: address }).catch(() => {
    throw new WorkosUnavailable()
  })

  return true
}

/** The WorkOS User Management client an invitation runs against, or the one a test passed in. */
function invitationClient(env: WorkosEnv, client?: InvitationClient): InvitationClient {
  return client ?? workosClient(env).userManagement
}

interface WorkosInviteOptions {
  signal?: AbortSignal
  client?: InvitationClient
}

/** Owners and admins invite people by email, through WorkOS. */
export async function sendWorkosInvite(
  env: WorkosEnv,
  userId: string,
  email: string,
  { signal, client }: WorkosInviteOptions = {},
): Promise<boolean> {
  const canSend = async () => {
    const role = await roleOf(env.DB, userId)

    return role === "owner" || role === "admin"
  }

  signal?.throwIfAborted()
  const allowed = await canSend()

  signal?.throwIfAborted()

  if (!allowed) return false

  return inviteOnce(invitationClient(env, client), email.trim().toLowerCase(), signal, canSend)
}

/** What a purchase invitation did: mailed a way in, or found a linked Vex account. */
export type BuyerInvite = "sent" | "existing"

/**
 * The invitation a purchase buys. It takes no Vex role: the welcome page checked the purchase
 * first, and WorkOS mails the address it was given. A linked Vex account can sign in directly.
 */
export async function inviteBuyer(
  env: WorkosEnv,
  email: string,
  client?: InvitationClient,
): Promise<BuyerInvite> {
  const missing = missingWorkosSettings(env)

  if (missing.length > 0) {
    console.error(`welcome: WorkOS is not configured; missing ${missing.join(", ")}`)

    throw new WorkosUnavailable()
  }

  const address = email.trim().toLowerCase()
  const workos = invitationClient(env, client)
  const users = await workos.listUsers({ email: address, limit: 100 }).catch(() => {
    throw new WorkosUnavailable()
  })

  const matching = users.data.flatMap((entry) =>
    entry.email.trim().toLowerCase() === address ? [entry] : [],
  )

  for (const candidate of matching) {
    const linked = await vexUserIdForWorkos(env, candidate.id)

    if (linked) return "existing"
  }

  await inviteOnce(workos, address)

  return "sent"
}

/** Send a purchase invite with its provenance set aside before WorkOS delivers it. */
export function invitePaidBuyer(
  env: WorkosEnv,
  email: string,
  purchase: WhopPurchase,
  analyticsSession?: string,
): Promise<BuyerInvite> {
  const issuer = env.WHOP_WORKOS_INVITER_ID

  if (!issuer) throw new WorkosUnavailable()

  const client = workosClient(env).userManagement

  return inviteBuyer(env, email, {
    listUsers: (input) => client.listUsers(input),
    listInvitations: async (input) => {
      const list = await client.listInvitations({ ...input, limit: 100 })

      // A previous manual grant stays manual, including before its first sign-in. Each listed
      // invite is fresh from this response, so its state is rewritten in place.
      return {
        data: list.data.map((invite) =>
          Object.assign(invite, {
            state: invite.state === "accepted" ? ("pending" as const) : invite.state,
          }),
        ),
      }
    },
    async sendInvitation({ email: address }) {
      const reserved = await reserveBuyerInvite(env.DB, address, purchase)

      if (!reserved) throw new WorkosUnavailable()

      const invitation = await client.sendInvitation({ email: address, inviterUserId: issuer })

      await recordBuyerInvite(env.DB, address, reserved, invitation.id)
      await trackBuyerInvite(env, address, invitation.id, Date.now(), analyticsSession)
    },
  })
}

/** The WorkOS setting names this environment is missing, so a failure can name the one to set. */
export function missingWorkosSettings(
  env: Pick<WorkosEnv, "WORKOS_API_KEY" | "WORKOS_CLIENT_ID" | "WORKOS_COOKIE_PASSWORD">,
): string[] {
  return [
    ...(env.WORKOS_CLIENT_ID ? [] : ["WORKOS_CLIENT_ID"]),
    ...(env.WORKOS_API_KEY ? [] : ["WORKOS_API_KEY"]),
    ...(env.WORKOS_COOKIE_PASSWORD && env.WORKOS_COOKIE_PASSWORD.length >= 32
      ? []
      : ["WORKOS_COOKIE_PASSWORD"]),
  ]
}
