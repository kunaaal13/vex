import { isNull } from "@vex/core/utils/guards"
import { z } from "zod"

import type { CiJob } from "./ci-store"
import type { PullRequestReviewResult } from "./review"

/** What a finished review posts to GitHub: its summary, whether it failed, and inline comments. */
export const ReviewPublication = z.object({
  summary: z.string().max(1000),
  failed: z.boolean(),
  comments: z
    .array(z.object({ path: z.string(), line: z.int().positive(), body: z.string() }))
    .max(12),
})

/** A review ready to post, as stored on its run before the write. */
export type ReviewPublication = z.infer<typeof ReviewPublication>

/** Text from the model as GitHub shows it: no mentions, no hidden markers, bounded. */
export function reviewBody(text: string): string {
  return text.replace(/@/g, "@​").replace(/<!--/g, "&lt;!--").slice(0, 2000)
}

/**
 * Turns a review that ran into the post: findings on added lines become inline comments, findings
 * on removed lines are listed in the summary, and the summary says how much was covered.
 */
export function reviewPublication(result: PullRequestReviewResult): ReviewPublication {
  const comments = result.findings
    .flatMap((finding) =>
      finding.side === "RIGHT"
        ? [
            {
              path: finding.path,
              line: finding.line,
              body: reviewBody(`**${finding.title}** (${finding.severity})\n\n${finding.body}`),
            },
          ]
        : [],
    )
    .slice(0, 12)
  const coverage =
    result.status === "completed"
      ? `Reviewed ${result.reviewedFiles} changed files.`
      : `Partial review. Reviewed ${result.reviewedFiles} changed files. Some files or checks were unavailable.`
  const count = comments.length
    ? `${comments.length} findings are attached to changed lines.`
    : "No inline findings."
  const removed = result.findings
    .flatMap((finding) =>
      finding.side === "LEFT" ? [`- ${finding.path}:${finding.line} — ${finding.title}`] : [],
    )
    .slice(0, 3)
  const removals = removed.length ? `\n\nFindings on removed lines:\n${removed.join("\n")}` : ""
  const summary =
    result.status === "skipped"
      ? "No reviewable text changes were available."
      : reviewBody(`${coverage} ${count}${removals}`).slice(0, 1000)

  return {
    failed: result.status === "skipped",
    summary,
    comments,
  }
}

/** The terminal Vex CI check for one job. */
export interface CiCheckOutcome {
  conclusion: "cancelled" | "success" | "failure"
  summary: string
}

/**
 * The check a finished job posts. `stale` means the PR closed, became a draft or moved to another
 * head since: the verdict no longer applies to it.
 */
export function ciCheckOutcome(
  job: Pick<CiJob, "status" | "exitCode">,
  stale: boolean,
): CiCheckOutcome {
  if (stale || job.status === "cancelled") {
    return {
      conclusion: "cancelled",
      summary: "This job was cancelled or the pull request changed.",
    }
  }

  if (job.status === "completed" && job.exitCode === 0) {
    return {
      conclusion: "success",
      summary: "The selected isolated runner passed verification for this commit.",
    }
  }

  if (!isNull(job.exitCode)) {
    return {
      conclusion: "failure",
      summary: `Verification exited with code ${job.exitCode}. See the Vex project run.`,
    }
  }

  return {
    conclusion: "failure",
    summary: "The isolated runner did not complete verification. See the Vex project run.",
  }
}
