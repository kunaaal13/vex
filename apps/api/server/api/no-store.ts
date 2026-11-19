import { createMiddleware } from "hono/factory"

import type { ApiEnv } from "./context"

/** Allows a private cache to reuse bytes only after the server authorizes and revalidates them. */
export const PRIVATE_REVALIDATION = "private, no-cache"

/** Account responses are no-store unless the route opts into private revalidation. */
export const noStore = createMiddleware<ApiEnv>(async (c, next) => {
  await next()

  if (c.res.headers.get("Cache-Control") === PRIVATE_REVALIDATION) return

  c.header("Cache-Control", "private, no-store")
})
