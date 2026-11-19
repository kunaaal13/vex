import { createMiddleware } from "hono/factory"

import type { ApiEnv } from "./context"

/**
 * Account data never sits in a shared cache. A route that returns bytes which cannot change under
 * their id sets its own `Cache-Control`, and that value stands.
 */
export const noStore = createMiddleware<ApiEnv>(async (c, next) => {
  await next()

  if (c.res.headers.has("Cache-Control")) return

  c.header("Cache-Control", "private, no-store")
})
