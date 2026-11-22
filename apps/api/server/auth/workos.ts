import { ANALYTICS_SESSION_COOKIE } from "@vex/core/analytics/session"
import { browserAnalyticsSession } from "@vex/server/analytics/posthog"
import {
  SIGN_IN_STATE_SECONDS,
  handoffChallenge,
  isHandoffNonce,
} from "@vex/server/auth/desktop-handoff"
import {
  WORKOS_SESSION_COOKIE,
  WORKOS_SESSION_SECONDS,
  WorkosUnavailable,
  revokeWorkosSessions,
  revokeWorkosUserSessions,
  startWorkosSession,
  vexUserIdForWorkos,
  workosClient,
  workosCookiePassword,
  type WorkosEnv,
} from "@vex/server/auth/workos"
import { setLimit } from "@vex/server/usage/monthly-turns"
import { type Context, Hono } from "hono"
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from "hono/cookie"
import { z } from "zod"

import { readBody } from "../transport/read-body"
import { setLandingHint } from "./landing-cookie"

type WorkosContext = Context<{ Bindings: Env & WorkosEnv }>

const CALLBACK_PATH = "/auth/workos/callback"
const WEBHOOK_BODY_MAX = 64 * 1024

const DesktopHandoff = z.object({
  nonce: z.string().refine(isHandoffNonce),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
})
const LoginState = z.object({
  codeVerifier: z.string().min(43).max(128),
  expiresAt: z.number(),
  desktop: DesktopHandoff.optional(),
  returnTo: z.string().optional(),
  analyticsSession: z.string().length(36).optional(),
})

type DesktopHandoff = z.infer<typeof DesktopHandoff>

/**
 * An app, MCP consent or connector callback path on this origin: any characters a path, query or
 * fragment may carry unencoded (RFC 3986), but never `//` or `/\` at the start, a backslash or
 * whitespace, so the browser cannot read it as another origin.
 */
export const ReturnTo = z
  .string()
  .max(2048)
  .regex(/^\/(?![/\\])[A-Za-z0-9\-._~!$&'()*+,;=:@/?%#]*$/)

const stateCookieName = (state: string) => `vex_workos_${state}`
const secureCookie = (env: WorkosEnv) => new URL(env.VEX_ORIGIN).protocol === "https:"

/** Page copy and browser-to-app links stay with the other Worker pages. */
export interface SignInPages {
  /** Back into the desktop app, with a ticket or the reason sign-in stopped. */
  finishDesktop: (params: Record<string, string>) => Response
  /** The sign-in service did not answer; the page offers a retry. */
  unavailable: (returnTo?: string) => Response
  failed: (returnTo?: string) => Response
}

/** Start hosted sign-in, remembering the verifier and where to go afterwards. */
async function beginSignIn(c: WorkosContext, pages: SignInPages, desktop?: DesktopHandoff) {
  const returnTo = desktop ? undefined : ReturnTo.safeParse(c.req.query("redirect")).data

  try {
    const client = workosClient(c.env)
    const options: Parameters<typeof client.userManagement.getAuthorizationUrlWithPKCE>[0] = {
      provider: "authkit",
      redirectUri: new URL(CALLBACK_PATH, c.env.VEX_ORIGIN).href,
    }

    if (desktop) options.prompt = "login"

    const result = await client.userManagement.getAuthorizationUrlWithPKCE(options)
    const authorization = new URL(result.url)
    const invitationToken = z.string().min(1).max(512).safeParse(c.req.query("invitation_token"))

    // The WorkOS SDK's PKCE helper accepts invitationToken but leaves it out of the URL.
    if (invitationToken.success && !desktop) {
      authorization.searchParams.set("invitation_token", invitationToken.data)
    }

    const analyticsSession = desktop
      ? undefined
      : browserAnalyticsSession(c.env, c.req.raw, getCookie(c, ANALYTICS_SESSION_COOKIE))
    const transaction = {
      codeVerifier: result.codeVerifier,
      expiresAt: Date.now() + SIGN_IN_STATE_SECONDS * 1000,
      desktop,
      returnTo,
      analyticsSession,
    }

    await setSignedCookie(
      c,
      stateCookieName(result.state),
      JSON.stringify(transaction),
      workosCookiePassword(c.env),
      {
        httpOnly: true,
        sameSite: "Lax",
        secure: secureCookie(c.env),
        path: CALLBACK_PATH,
        maxAge: SIGN_IN_STATE_SECONDS,
      },
    )
    c.header("Cache-Control", "no-store")
    c.header("Referrer-Policy", "no-referrer")

    return c.redirect(authorization.href)
  } catch (error) {
    if (error instanceof WorkosUnavailable) return pages.unavailable(returnTo)

    throw error
  }
}

/**
 * A refused exchange answers the sign-in page, an outage answers a retry page, and anything
 * unexpected is logged rather than shown.
 */
async function startSession(
  c: WorkosContext,
  input: Parameters<typeof startWorkosSession>[1],
): Promise<{ token: string | null; unavailable: boolean }> {
  try {
    const token = await startWorkosSession(c.env, input, (promise) => {
      c.executionCtx.waitUntil(promise)
    })

    return { token, unavailable: false }
  } catch (error) {
    if (error instanceof WorkosUnavailable) return { token: null, unavailable: true }

    // The class alone: a driver error carries bound values, and one of them is a sealed session.
    console.error("workos sign-in failed", error instanceof Error ? error.name : typeof error)

    return { token: null, unavailable: false }
  }
}

/** Keep the cookies a handler set on a page response. */
function withCookies(c: WorkosContext, response: Response) {
  for (const cookie of c.res.headers.getSetCookie()) response.headers.append("Set-Cookie", cookie)

  return response
}

function parseJson(value: string) {
  try {
    return z.json().parse(JSON.parse(value))
  } catch {
    return null
  }
}

/** AuthKit sends the browser back here: issue the credential, or the desktop ticket. */
async function callback(c: WorkosContext, pages: SignInPages) {
  const state = c.req.query("state")

  if (!isHandoffNonce(state) || !c.env.WORKOS_COOKIE_PASSWORD) return pages.failed()

  const name = stateCookieName(state)
  const data = await getSignedCookie(c, c.env.WORKOS_COOKIE_PASSWORD, name)

  deleteCookie(c, name, { path: CALLBACK_PATH, secure: secureCookie(c.env) })

  if (!data) return withCookies(c, pages.failed())

  const transaction = LoginState.safeParse(parseJson(data))

  if (!transaction.success || transaction.data.expiresAt <= Date.now()) {
    return withCookies(c, pages.failed())
  }

  const { codeVerifier, desktop, analyticsSession } = transaction.data
  const returnTo = ReturnTo.safeParse(transaction.data.returnTo).data
  const code = c.req.query("code")
  const issued = code
    ? await startSession(c, { code, codeVerifier, challenge: desktop?.challenge, analyticsSession })
    : { token: null, unavailable: false }

  if (desktop) {
    // Either way the app stops waiting; only a ticket signs it in.
    const params = issued.token
      ? { handoff: desktop.nonce, ticket: issued.token }
      : { handoff: desktop.nonce, error: "failed" }

    return withCookies(c, pages.finishDesktop(params))
  }

  if (issued.unavailable) return withCookies(c, pages.unavailable(returnTo))

  if (!issued.token) return withCookies(c, pages.failed(returnTo))

  setCookie(c, WORKOS_SESSION_COOKIE, issued.token, {
    httpOnly: true,
    secure: secureCookie(c.env),
    sameSite: "Lax",
    path: "/",
    maxAge: WORKOS_SESSION_SECONDS,
  })
  setLandingHint(c, c.env.VEX_ORIGIN, await handoffChallenge(issued.token))

  c.header("Cache-Control", "no-store")
  c.header("Referrer-Policy", "no-referrer")

  return c.redirect(returnTo ?? "/", 303)
}

/** Make the account inert after its identity was deleted at the provider; the data stays. */
async function disableAccount(env: Env, userId: string) {
  if (env.ACCOUNT_USAGE_SHARDS) {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO user_limits (user_id, disabled)
          SELECT ?1, 1 WHERE NOT EXISTS (SELECT 1 FROM account_usage_routes WHERE user_id = ?1)
          ON CONFLICT (user_id) DO UPDATE SET disabled = 1`).bind(userId),
      env.DB.prepare(
        "UPDATE account_usage_routes SET blocked_at = COALESCE(blocked_at, ?) WHERE user_id = ?",
      ).bind(Date.now(), userId),
    ])
  } else {
    await setLimit(env.DB, userId, { disabled: true })
  }

  const hub = env.USER_HUB.getByName(userId)
  let failed = false

  try {
    await hub.disconnectSessions()
  } catch {
    failed = true
  }

  try {
    await hub.disconnectAccount()
  } catch {
    failed = true
  }

  // The identity cannot sign in again. Attempt to retire its paid computer even if a socket
  // could not be closed; a failed step must not prevent the remaining cleanup.
  try {
    await env.RUNNER_HUB.getByName(userId).retireManagedComputer()
  } catch {
    failed = true
  }

  if (failed) throw new Error("Could not complete account disconnection")
}

/** Close sockets whose credentials ended. Other devices can keep using their sessions. */
export async function disconnectEndedSessions(env: Env, userId: string) {
  await env.USER_HUB.getByName(userId).disconnectSessions("ended")
}

/** WorkOS hosted browser, desktop, callback and signed event routes. */
export function workosRoutes(pages: SignInPages) {
  return new Hono<{ Bindings: Env & WorkosEnv }>()
    .get("/desktop/workos", (c) => {
      const desktop = DesktopHandoff.safeParse({
        nonce: c.req.query("handoff"),
        challenge: c.req.query("challenge"),
      })

      return desktop.success ? beginSignIn(c, pages, desktop.data) : pages.failed()
    })
    .get(CALLBACK_PATH, (c) => callback(c, pages))
    .post("/auth/workos/events", async (c) => {
      const { WORKOS_WEBHOOK_SECRET } = c.env
      const signature = c.req.header("WorkOS-Signature")

      // Not configured yet is a fault on our side, so WorkOS retries the delivery instead of
      // recording it as refused. A 404 here would also read as "the router does not own this path"
      // and hand the request to the page.
      if (!WORKOS_WEBHOOK_SECRET) return c.text("Webhook is not configured", 503)

      if (!signature) return c.text("Invalid signature", 400)

      const payload = await readBody(c.req.raw.body, WEBHOOK_BODY_MAX)

      if (!payload) return c.text("Event is too large", 413)

      const event = await workosClient(c.env)
        .webhooks.constructEvent({ payload, sigHeader: signature, secret: WORKOS_WEBHOOK_SECRET })
        .catch(() => null)

      if (!event) return c.text("Invalid event", 400)

      if (event.event === "session.revoked") {
        await revokeWorkosSessions(c.env, event.data.id)

        const userId = await vexUserIdForWorkos(c.env, event.data.userId)

        if (userId) await disconnectEndedSessions(c.env, userId)
      }

      // A deleted identity must not keep reaching Vex through a grant, a runner or a schedule.
      if (event.event === "user.deleted") {
        const userId = await revokeWorkosUserSessions(c.env, event.data.id)

        if (userId) await disableAccount(c.env, userId)
      }

      return c.body(null, 204)
    })
}

/** The browser sign-in that an MCP client's consent page sends people through. */
export function signInRoute(c: WorkosContext, pages: SignInPages) {
  return beginSignIn(c, pages)
}
