import { getAuth } from "@kriyabot/auth/better-auth"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { csrf } from "hono/csrf"
import { HTTPException } from "hono/http-exception"

import { type ApiEnv, noStore, requireUser, versionGate } from "./context"
import { files } from "./files"
import { v1 } from "./reads"

/** The desktop app's page origin (its `app://` scheme), allowed across origins. */
export const DESKTOP_ORIGIN = "app://kriyabot"

/** Origins that may call the API: Kriya itself and the desktop app. */
function allowedOrigins(env: Env): string[] {
  return [new URL(env.BETTER_AUTH_URL).origin, DESKTOP_ORIGIN]
}

/**
 * `/api`: Kriya's HTTP API for the apps. Better Auth at `/api/auth/*`; the signed-in reads at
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
