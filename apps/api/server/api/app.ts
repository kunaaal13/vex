import { getAuth, getOpenSignUpAuth } from "@vex/server/auth/better-auth"
import {
  handoffChallenge,
  handoffKey,
  isHandoffNonce,
  sameHandoffChallenge,
} from "@vex/server/auth/desktop-handoff"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { csrf } from "hono/csrf"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"

import { type ApiEnv, noStore, requireUser, versionGate } from "./context"
import { v1 } from "./reads"
import { attachments } from "./routes/attachments"
import { icons } from "./routes/icons"
import { invites } from "./routes/invites"
import { notificationAnswers } from "./routes/notification-answers"
import { voice } from "./routes/voice"

/** True only in the Vite development server; all builds replace it with false. */
declare const __VEX_LOCAL_DEV__: boolean

/** The desktop app's page origin (its `app://` scheme), allowed across origins. */
export const DESKTOP_ORIGIN = "app://vex"

/**
 * The page origin the desktop app used before it was renamed. Still allowed: an app built before
 * the rename is running on users' machines and calls this API from there.
 */
export const LEGACY_DESKTOP_ORIGIN = "app://kriyabot"

/** Origins that may call the API: Vex itself and the desktop app, before and after the rename. */
function allowedOrigins(env: Env): string[] {
  return [new URL(env.BETTER_AUTH_URL).origin, DESKTOP_ORIGIN, LEGACY_DESKTOP_ORIGIN]
}

/**
 * `/api`: Vex's HTTP API for the apps. Better Auth at `/api/auth/*`; the signed-in reads at
 * `/api/v1/*`; files, voice notes, icons and invites beside them. Clients send the session as a
 * cookie (same origin) or `Authorization: Bearer` (the desktop app); live state stays on the
 * agents sockets.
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
  .on(["GET", "POST"], "/auth/*", (c) => getAuth(c.env).handler(c.req.raw))
  .post("/desktop/handoff", async (c) => {
    const input = z
      .object({ ticket: z.string(), verifier: z.string() })
      .safeParse(await c.req.json().catch(() => null))

    if (
      !input.success ||
      !isHandoffNonce(input.data.ticket) ||
      !isHandoffNonce(input.data.verifier)
    ) {
      return c.json({ token: null }, 400)
    }

    const stored = await c.env.OAUTH_KV.get(handoffKey(input.data.ticket), "json")
    const record = z.object({ token: z.string(), challenge: z.string() }).safeParse(stored)

    if (!record.success) return c.json({ token: null }, 404)

    const challenge = await handoffChallenge(input.data.verifier)

    if (!sameHandoffChallenge(record.data.challenge, challenge)) {
      return c.json({ token: null }, 404)
    }

    return c.json({ token: record.data.token })
  })
  // Local development only: creates and signs in the owner account so a fresh checkout has a way
  // in. Refused unless the Worker is running locally, and the page's button that calls it is
  // compiled out of a release build. See `shared/auth/dev-sign-in.ts` in the desktop app.
  //
  // Registered before `requireUser` on purpose: the whole point is that nobody is signed in yet.
  .post("/dev/sign-in", async (c) => {
    if (typeof __VEX_LOCAL_DEV__ === "undefined" || !__VEX_LOCAL_DEV__) {
      return c.json({ message: "Not found." }, 404)
    }

    const auth = getOpenSignUpAuth(c.env)
    const input = z
      .object({
        name: z.string().optional(),
        email: z.string().optional(),
        password: z.string().optional(),
      })
      .safeParse(await c.req.json().catch(() => null))

    if (!input.success) return c.json({ message: "Invalid request body." }, 400)

    const email = input.data.email?.trim().toLowerCase()
    const password = input.data.password

    if (!email || !password) return c.json({ message: "Email and password are required." }, 400)

    // Sign in first: the account usually exists after the first run.
    const signedIn = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    })

    if (signedIn.ok) return signedIn

    // No account yet: create the owner. `decideSignUp` allows this only for `OWNER_EMAIL`.
    const created = await auth.api.signUpEmail({
      body: { email, password, name: input.data.name?.trim() || "Local Dev" },
      asResponse: true,
    })

    return created
  })
  // Everything after Better Auth's own routes needs a signed-in user.
  .use(requireUser)
  .route("/", attachments)
  .route("/", voice)
  .route("/", icons)
  .route("/", invites)
  .route("/", notificationAnswers)
  .route("/v1", v1)
  .onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status)

    console.error("api error", error)

    return c.json({ error: "Something went wrong. Try again." }, 500)
  })

/** The API's routes and types, for the typed client (`hono/client`). */
export type ApiType = typeof api
