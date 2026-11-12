import { isRedirect } from "@tanstack/react-router"

/**
 * `catch` handler for loader reads: a failed read stays in the query cache for the observing
 * component to show in place; only a sign-in redirect stops the navigation.
 */
export function keepReadError(error: unknown): undefined {
  if (isRedirect(error)) throw error

  return undefined
}
