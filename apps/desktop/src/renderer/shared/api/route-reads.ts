import { isRedirect, redirect } from "@tanstack/react-router"
import { SessionExpiredError } from "@vex/core/shared/failure"

import { signInRoute } from "@/shared/lib/return-to"

/**
 * `catch` handler for loader reads: a failed read stays in the query cache for the observing
 * component to show in place; only a sign-in redirect stops the navigation.
 */
export function keepReadError(cause: unknown): undefined {
  if (isRedirect(cause)) throw cause

  if (cause instanceof SessionExpiredError) throw redirect(signInRoute(cause.returnTo))

  return undefined
}
