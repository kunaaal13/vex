import { createMiddleware } from "hono/factory"

import type { ApiEnv } from "./context"

/** Allows a private cache to reuse bytes only after the server authorizes and revalidates them. */
export const PRIVATE_REVALIDATION = "private, no-cache"

/** Lets only this browser keep a response for `seconds`, for bytes that are the same for everyone. */
export function privateMaxAge(seconds: number): string {
  return `private, max-age=${seconds}`
}

/** A route's own policy that `noStore` keeps: revalidation, or a private `privateMaxAge`. */
const ROUTE_POLICY = /^private, (?:no-cache|max-age=\d+)$/

/** Account responses are no-store unless the route opts into a private policy of its own. */
export const noStore = createMiddleware<ApiEnv>(async (c, next) => {
  await next()

  if (ROUTE_POLICY.test(c.res.headers.get("Cache-Control") ?? "")) return

  c.header("Cache-Control", "private, no-store")
})
