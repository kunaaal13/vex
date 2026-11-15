import { getAuth } from "@vex/auth/better-auth"
import { handoffKey, isHandoffNonce } from "@vex/auth/desktop-handoff"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { csrf } from "hono/csrf"
import { HTTPException } from "hono/http-exception"

import { type ApiEnv, noStore, requireUser, versionGate } from "./context"
import { files } from "./files"
import { v1 } from "./reads"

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
  // The desktop app polls here while Google sign-in runs in the browser; the nonce it chose is the
  // credential, and the one-time token is handed out once.
  .get("/desktop/handoff/:nonce", async (c) => {
    const nonce = c.req.param("nonce")

    if (!isHandoffNonce(nonce)) return c.json({ token: null }, 400)

    const token = await c.env.OAUTH_KV.get(handoffKey(nonce))

    if (token) await c.env.OAUTH_KV.delete(handoffKey(nonce))

    return c.json({ token })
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

    const auth = getAuth(c.env)
    const body = await c.req.json<{ name?: string; email?: string; password?: string }>()
    const email = body.email?.trim().toLowerCase()
    const password = body.password

    if (!email || !password) return c.json({ message: "Email and password are required." }, 400)

    // Sign in first: the account usually exists after the first run.
    const signedIn = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    })

    if (signedIn.ok) return signedIn

    // No account yet: create the owner. `decideSignUp` allows this only for `OWNER_EMAIL`.
    const created = await auth.api.signUpEmail({
      body: { email, password, name: body.name?.trim() || "Local Dev" },
      asResponse: true,
    })

    return created
  })
  // Everything after Better Auth's own routes needs a signed-in user.
  .use(requireUser)
  .route("/", files)
  .route("/v1", v1)
  .onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status)

    console.error("api error", error)

    return c.json({ error: "Something went wrong. Try again." }, 500)
  })

/** The API's routes and types, for the typed client (`hono/client`). */
export type ApiType = typeof api
