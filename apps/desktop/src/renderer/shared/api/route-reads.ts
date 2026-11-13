import { isRedirect } from "@tanstack/react-router"

/**
 * `catch` handler for loader reads: a failed read stays in the query cache for the observing
 * component to show in place; only a sign-in redirect stops the navigation.
 */
export function keepReadError(cause: unknown): undefined {
  if (isRedirect(cause)) throw cause

  return undefined
}
