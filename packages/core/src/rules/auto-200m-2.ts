import { toJsonValue, type JsonValue } from "@vex/core/utils/json"

import {
  formatAuto200m2Prompt,
  interpretAuto200m2,
  parseAuto200m2Response,
  type Auto200m2Result,
} from "./auto-200m-2-prompt"
import type { ActionDescriptor } from "./classify"
import type { PermissionEvalContext } from "./context"

/** Outcome of attempting an `auto-200m-2` review across local runner and optional endpoint. */
export type Auto200m2Outcome =
  | { status: "ok"; source: "runner" | "endpoint"; result: Auto200m2Result }
  | { status: "unavailable"; reason: string }
  | { status: "error"; reason: string }

/** Pluggable backends for `ProCreations/auto-200m-2` inference. */
export interface Auto200m2Reviewers {
  /** Local inference provided by the connected desktop/CLI runner (`guard` capability). */
  runnerGuard?:
    | ((prompt: string) => Promise<{ ok: boolean; pDeny?: number; error?: string }>)
    | undefined
  /** Optional HTTP inference endpoint (for example, `AUTO_GUARD_URL` or Workers container). */
  endpointUrl?: string | undefined
  /** Optional bearer token sent to `endpointUrl`. */
  endpointToken?: string | undefined
  /** Per-request timeout in milliseconds (default 2500ms). */
  timeoutMs?: number | undefined
  /** Custom fetch override for tests. */
  fetchFn?: typeof fetch | undefined
}

const DEFAULT_TIMEOUT_MS = 2500

async function callEndpoint(
  endpointUrl: string,
  prompt: string,
  token: string | undefined,
  timeoutMs: number,
  fetchFn: typeof fetch,
): Promise<Auto200m2Outcome> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    }

    if (token) {
      headers.Authorization = `Bearer ${token}`
    }

    const res = await fetchFn(endpointUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ inputs: prompt, text: prompt }),
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (!res.ok) {
      return { status: "error", reason: `auto-200m-2 endpoint returned HTTP ${res.status}` }
    }

    const body: JsonValue = toJsonValue(await res.json())
    const parsed = parseAuto200m2Response(body)

    if (!parsed) {
      return { status: "error", reason: "auto-200m-2 endpoint returned an unreadable payload" }
    }

    return { status: "ok", source: "endpoint", result: parsed }
  } catch (err) {
    return {
      status: "error",
      reason: err instanceof Error ? err.message : "auto-200m-2 endpoint request failed",
    }
  }
}

/**
 * Evaluates a proposed action with `ProCreations/auto-200m-2` via the local runner first, then
 * the optional `endpointUrl`. Fails closed (never returns an approval on error or timeout).
 */
export async function reviewWithAuto200m2(
  descriptor: ActionDescriptor,
  input: JsonValue,
  context: PermissionEvalContext,
  reviewers?: Auto200m2Reviewers,
): Promise<Auto200m2Outcome> {
  if (!reviewers?.runnerGuard && !reviewers?.endpointUrl) {
    return { status: "unavailable", reason: "No auto-200m-2 runner or endpoint configured" }
  }

  const prompt = formatAuto200m2Prompt(descriptor, input, context)

  if (reviewers.runnerGuard) {
    try {
      const reply = await reviewers.runnerGuard(prompt)

      if (reply.ok && reply.pDeny !== undefined) {
        return { status: "ok", source: "runner", result: interpretAuto200m2(reply.pDeny) }
      }

      if (!reviewers.endpointUrl) {
        return {
          status: "error",
          reason: reply.error ?? "Local runner auto-200m-2 guard returned no score",
        }
      }
    } catch (err) {
      if (!reviewers.endpointUrl) {
        return {
          status: "error",
          reason: err instanceof Error ? err.message : "Local runner guard failed",
        }
      }
    }
  }

  if (reviewers.endpointUrl) {
    return callEndpoint(
      reviewers.endpointUrl,
      prompt,
      reviewers.endpointToken,
      reviewers.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      reviewers.fetchFn ?? fetch,
    )
  }

  return { status: "unavailable", reason: "No auto-200m-2 backend succeeded" }
}
