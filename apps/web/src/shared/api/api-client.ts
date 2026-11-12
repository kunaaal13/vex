import { hasKey, isString } from "@kriyabot/shared/guards"
import { redirect } from "@tanstack/react-router"
import { hc } from "hono/client"

import type { ApiType } from "../../../server/api/app"

/** The typed client for Kriya's `/api` (same origin; the session cookie rides along). */
export const api = hc<ApiType>("/", { init: { credentials: "include" } }).api

/**
 * The JSON body of an API response. A 401 becomes a sign-in redirect (loaders rethrow it and the
 * query cache navigates on it); any other failure throws the API's own message.
 */
export async function readJson<T>(
  pending: Promise<{ ok: boolean; status: number; json: () => Promise<T> }>,
): Promise<T> {
  const response = await pending

  if (response.status === 401) throw redirect({ to: "/sign-in" })

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const message = hasKey(body, "error") && isString(body.error) ? body.error : null

    throw new Error(message ?? `Kriya answered ${response.status}. Try again.`)
  }

  return response.json()
}
