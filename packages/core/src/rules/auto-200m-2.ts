import { errorMessage } from "@vex/core/utils/errors"
import type { JsonValue } from "@vex/core/utils/json"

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
  /**
   * An HTTP inference endpoint (for example, `AUTO_GUARD_URL`), injected by the server layer
   * (`@vex/engines/auto-guard-endpoint`): it posts the prompt and resolves to the response body,
   * or rejects on a timeout or a non-2xx answer. This module never does I/O itself.
   */
  endpoint?: ((prompt: string) => Promise<JsonValue>) | undefined
}

async function callEndpoint(
  endpoint: (prompt: string) => Promise<JsonValue>,
  prompt: string,
): Promise<Auto200m2Outcome> {
  try {
    const parsed = parseAuto200m2Response(await endpoint(prompt))

    if (!parsed) {
      return { status: "error", reason: "auto-200m-2 endpoint returned an unreadable payload" }
    }

    return { status: "ok", source: "endpoint", result: parsed }
  } catch (cause) {
    return { status: "error", reason: errorMessage(cause, "auto-200m-2 endpoint request failed") }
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
  if (!reviewers?.runnerGuard && !reviewers?.endpoint) {
    return { status: "unavailable", reason: "No auto-200m-2 runner or endpoint configured" }
  }

  const prompt = formatAuto200m2Prompt(descriptor, input, context)

  if (reviewers.runnerGuard) {
    try {
      const reply = await reviewers.runnerGuard(prompt)

      if (reply.ok && reply.pDeny !== undefined) {
        return { status: "ok", source: "runner", result: interpretAuto200m2(reply.pDeny) }
      }

      if (!reviewers.endpoint) {
        return {
          status: "error",
          reason: reply.error ?? "Local runner auto-200m-2 guard returned no score",
        }
      }
    } catch (cause) {
      if (!reviewers.endpoint) {
        return { status: "error", reason: errorMessage(cause, "Local runner guard failed") }
      }
    }
  }

  if (reviewers.endpoint) return callEndpoint(reviewers.endpoint, prompt)

  return { status: "unavailable", reason: "No auto-200m-2 backend succeeded" }
}
