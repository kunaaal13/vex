import type { GuardianJudgment } from "@vex/core/protocol/permissions"
import type { JsonValue } from "@vex/core/utils/json"

import type { ActionDescriptor } from "./classify"
import type { PermissionEvalContext } from "./context"
import {
  buildGuardianJevState,
  buildGuardianTextPrompt,
  jevScoresToJudgment,
  parseGuardianTextResponse,
  type GuardianJevScores,
} from "./guardian-prompts"

/** Pluggable cloud reviewers injected by the server/engine layer. */
export interface CloudGuardianReviewers {
  reviewWithJev?:
    | ((state: JsonValue, descriptor: ActionDescriptor) => Promise<GuardianJevScores | null>)
    | undefined
  reviewWithWorkersAi?: ((prompt: string) => Promise<string | null>) | undefined
}

/** Result of running Cloud Guardian review (Jev first, then Workers AI). */
export type CloudGuardianOutcome =
  | { status: "ok"; reviewer: "jev" | "workers-ai"; judgment: GuardianJudgment }
  | { status: "error"; reason: string }

/**
 * Evaluates a proposed action using the injected Cloud Guardian reviewers (TypeSafe Jev first,
 * Workers AI text fallback second). Fails closed when neither reviewer yields a valid judgment.
 */
export async function runCloudGuardian(
  descriptor: ActionDescriptor,
  input: JsonValue,
  context: PermissionEvalContext,
  reviewers?: CloudGuardianReviewers,
): Promise<CloudGuardianOutcome> {
  if (!reviewers?.reviewWithJev && !reviewers?.reviewWithWorkersAi) {
    return { status: "error", reason: "No cloud permission reviewer is configured" }
  }

  let lastError = "Cloud guardian did not return a judgment"

  if (reviewers.reviewWithJev) {
    try {
      const scores = await reviewers.reviewWithJev(
        buildGuardianJevState(descriptor, input, context),
        descriptor,
      )

      if (scores) {
        return {
          status: "ok",
          reviewer: "jev",
          judgment: jevScoresToJudgment(scores, descriptor),
        }
      }

      lastError = "Jev permission review returned null"
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Jev permission review failed"
    }
  }

  if (reviewers.reviewWithWorkersAi) {
    try {
      const raw = await reviewers.reviewWithWorkersAi(
        buildGuardianTextPrompt(descriptor, input, context),
      )

      if (raw) {
        const parsed = parseGuardianTextResponse(raw)

        if (parsed) {
          return { status: "ok", reviewer: "workers-ai", judgment: parsed }
        }

        lastError = "Workers AI guardian returned malformed JSON"
      } else {
        lastError = "Workers AI guardian returned an empty response"
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Workers AI guardian failed"
    }
  }

  return { status: "error", reason: lastError }
}
