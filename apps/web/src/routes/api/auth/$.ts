import { getAuth } from "@kriyabot/auth/better-auth"
import { createFileRoute } from "@tanstack/react-router"
import { env } from "cloudflare:workers"

/** Better Auth's own endpoints: sign-up, sign-in, sign-out, session. */
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => getAuth(env).handler(request),
      POST: ({ request }) => getAuth(env).handler(request),
    },
  },
})
