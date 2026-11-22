import { isHandoffNonce } from "@vex/server/auth/desktop-handoff"
import {
  WORKOS_SESSION_COOKIE,
  WorkosUnavailable,
  redeemWorkosHandoff,
  signOutWorkos,
} from "@vex/server/auth/workos"
import { Hono } from "hono"
import { deleteCookie } from "hono/cookie"
import { cors } from "hono/cors"
import { csrf } from "hono/csrf"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"

import { clearLandingHint } from "../auth/landing-cookie"
import { disconnectEndedSessions } from "../auth/workos"
import { type ApiEnv, noStore, requireUser, versionGate } from "./context"
import { v1 } from "./reads"
import { attachments } from "./routes/attachments"
import { githubCallback, githubProject } from "./routes/github-project"
import { icons } from "./routes/icons"
import { invites } from "./routes/invites"
import { notificationAnswers } from "./routes/notification-answers"
import { obsidian } from "./routes/obsidian"
import { voice } from "./routes/voice"
import { webPush } from "./routes/web-push"

/** The desktop app's page origin (its `app://` scheme), allowed across origins. */
export const DESKTOP_ORIGIN = "app://vex"

/**
 * The page origin the desktop app used before it was renamed. Still allowed: an app built before
 * the rename is running on users' machines and calls this API from there.
 */
export const LEGACY_DESKTOP_ORIGIN = "app://kriyabot"

/** Origins that may call the API: Vex itself and the desktop app, before and after the rename. */
function allowedOrigins(env: Env): string[] {
  return [new URL(env.VEX_ORIGIN).origin, DESKTOP_ORIGIN, LEGACY_DESKTOP_ORIGIN]
}

/**
 * `/api`: Vex's HTTP API for the apps. The signed-in reads at `/api/v1/*`; files, voice notes,
 * icons and invites beside them. Clients send the session as a cookie (same origin) or
 * `Authorization: Bearer` (the desktop app); live state stays on the agents sockets.
 */
export const api = new Hono<ApiEnv>()
  .basePath("/api")
  .use((c, next) =>
    cors({
      origin: allowedOrigins(c.env),
      allowHeaders: ["Authorization", "Content-Type", "X-Kriyabot-Client"],
      exposeHeaders: ["set-auth-token"],
      credentials: true,
    })(c, next),
  )
  // A cookie-carrying form post from another site never reaches a handler.
  .use((c, next) => csrf({ origin: allowedOrigins(c.env) })(c, next))
  .use(versionGate)
  .use(noStore)
  // Registered before `requireUser`: the whole point is that the credential is being ended.
  .post("/auth/sign-out", async (c) => {
    const signedOut = await signOutWorkos(c.req.raw, c.env)

    if (signedOut) c.executionCtx.waitUntil(disconnectEndedSessions(c.env, signedOut.userId))

    deleteCookie(c, WORKOS_SESSION_COOKIE, {
      path: "/",
      secure: new URL(c.env.VEX_ORIGIN).protocol === "https:",
    })
    clearLandingHint(c, c.env.VEX_ORIGIN)

    return c.json({ signedOut: Boolean(signedOut) })
  })
  // The desktop app trades the ticket a browser sign-in handed back for its own credential.
  .post("/desktop/handoff", async (c) => {
    const input = z
      .object({ ticket: z.string(), verifier: z.string() })
      .safeParse(await c.req.json().catch(() => null))

    if (
      !input.success ||
      !isHandoffNonce(input.data.ticket) ||
      !isHandoffNonce(input.data.verifier)
    ) {
      return c.json({ error: "That sign-in is not valid." }, 400)
    }

    const token = await redeemWorkosHandoff(c.env, input.data, (promise) => {
      c.executionCtx.waitUntil(promise)
    })

    if (!token) return c.json({ error: "Sign-in expired or was already used." }, 404)

    c.header("set-auth-token", token)

    return c.json({ complete: true })
  })
  // Everything after sign-in needs a signed-in user.
  .use(requireUser)
  .route("/", githubCallback)
  .route("/", attachments)
  .route("/", voice)
  .route("/", icons)
  .route("/", invites)
  .route("/", notificationAnswers)
  .route("/", webPush)
  .route("/obsidian", obsidian)
  .route("/v1", v1)
  .route("/v1", githubProject)
  .onError((error, c) => {
    if (error instanceof WorkosUnavailable) return c.json({ error: error.message }, 503)

    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status)

    // The class alone: a D1 driver error carries the statement's bound values, and one of them
    // can be a sealed session.
    console.error("api error", error instanceof Error ? error.name : typeof error)

    return c.json(
      { error: "Vex could not confirm this request. Check whether it went through." },
      500,
    )
  })

/** The API's routes and types, for the typed client (`hono/client`). */
export type ApiType = typeof api
