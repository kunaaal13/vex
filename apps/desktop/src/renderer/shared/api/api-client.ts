import type { ApiType } from "@vex/api/types"
import { ApiFailure, SessionExpiredError } from "@vex/core/shared/failure"
import { hasKey, isString } from "@vex/core/shared/guards"
import { hc } from "hono/client"

/** The typed client for Vex's `/api` (same origin; the session cookie rides along). */
export const api = hc<ApiType>("/", { init: { credentials: "include" } }).api

const REFUSED = "Vex could not do that. Try again."

/** Where to return to after signing in: this page, so the profile survives the round trip. */
function returnTo(): string {
  const { pathname, search } = window.location

  return pathname === "/sign-in" ? "/" : `${pathname}${search}`
}

/**
 * The JSON body of an API response. A 401 throws `SessionExpiredError` carrying this page, so
 * signing in returns here; any other failure throws an `ApiFailure` with its status, so the words
 * come from the status and the app's own sentence rather than from an HTTP code.
 */
export async function readJson<T>(
  pending: Promise<{ ok: boolean; status: number; json: () => Promise<T> }>,
): Promise<T> {
  const response = await pending

  if (response.status === 401) throw new SessionExpiredError(returnTo())

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const message = hasKey(body, "error") && isString(body.error) ? body.error : REFUSED

    throw new ApiFailure(response.status, message)
  }

  return response.json()
}
