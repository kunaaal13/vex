/**
 * Reading `gh pr view --json …`, pure: the branch's pull request and its health (state, review
 * decision, and the checks rolled up into one CI state).
 */

import type { GitPullRequest } from "@kriyabot/protocol/projects"
import { z } from "zod"

/** The fields asked of `gh pr view`. */
export const PR_VIEW_FIELDS =
  "number,url,state,isDraft,title,headRefName,headRefOid,reviewDecision,statusCheckRollup"

const Check = z.object({
  /** A check run's: QUEUED, IN_PROGRESS, COMPLETED… */
  status: z.string().optional(),
  /** A check run's: SUCCESS, FAILURE, NEUTRAL… */
  conclusion: z.string().nullable().optional(),
  /** A commit status's: SUCCESS, PENDING, FAILURE, ERROR. */
  state: z.string().optional(),
})

const PrView = z.object({
  number: z.int().positive(),
  url: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean().catch(false),
  title: z.string(),
  headRefName: z.string(),
  headRefOid: z.string().nullable().catch(null),
  reviewDecision: z.string().nullable().catch(null),
  statusCheckRollup: z.array(Check).nullable().catch(null),
})

const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "STARTUP_FAILURE"])

/** One check's result: failing, pending or passing. */
function checkState(check: z.infer<typeof Check>): "failing" | "pending" | "passing" {
  const result = check.conclusion ?? check.state ?? ""

  if (FAILED.has(result)) return "failing"

  if (check.status && check.status !== "COMPLETED") return "pending"

  return result === "PENDING" || result === "EXPECTED" ? "pending" : "passing"
}

/** Every check rolled into one: any failure fails, else anything running is pending; null without checks. */
export function rollupCi(checks: readonly z.infer<typeof Check>[]): GitPullRequest["ci"] {
  if (checks.length === 0) return null

  const states = new Set(checks.map(checkState))

  if (states.has("failing")) return "failing"

  return states.has("pending") ? "pending" : "passing"
}

/** The review decision as the link keeps it; null when none is required or given. */
function review(decision: string | null): GitPullRequest["review"] {
  if (decision === "APPROVED") return "approved"

  return decision === "CHANGES_REQUESTED" ? "changes_requested" : null
}

const STATES = {
  OPEN: "open",
  MERGED: "merged",
  CLOSED: "closed",
} satisfies Record<z.infer<typeof PrView>["state"], GitPullRequest["state"]>

/** JSON text as a value, or null when it is not JSON. */
function parseJson(text: string): z.infer<ReturnType<typeof z.json>> {
  try {
    return z.json().parse(JSON.parse(text))
  } catch {
    return null
  }
}

/** The pull request in `gh pr view --json` output, or null when it does not parse. */
export function parsePrView(stdout: string): GitPullRequest | null {
  const parsed = PrView.safeParse(parseJson(stdout))

  if (!parsed.success) return null

  const pr = parsed.data
  const state = pr.state === "OPEN" && pr.isDraft ? "draft" : STATES[pr.state]

  return {
    number: pr.number,
    url: pr.url,
    state,
    title: pr.title,
    headBranch: pr.headRefName,
    headSha: pr.headRefOid,
    review: review(pr.reviewDecision),
    ci: rollupCi(pr.statusCheckRollup ?? []),
  }
}
