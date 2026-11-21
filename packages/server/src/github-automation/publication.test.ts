import { expect, test } from "bun:test"

import { ciCheckOutcome, reviewPublication } from "./publication"
import type { ReviewFinding } from "./review"

function finding(side: "LEFT" | "RIGHT", title: string): ReviewFinding {
  return {
    side,
    title,
    path: "src/a.ts",
    line: 3,
    severity: "high",
    body: "ping @someone <!-- hidden -->",
    specialist: "correctness",
  }
}

test("findings on added lines become comments and removed lines are listed", () => {
  const post = reviewPublication({
    status: "completed",
    findings: [finding("RIGHT", "Bug"), finding("LEFT", "Gone")],
    failedSpecialists: [],
    reviewedFiles: 2,
    skippedFiles: 0,
    discardedFindings: 0,
  })

  expect(post.failed).toBe(false)
  expect(post.comments).toHaveLength(1)
  expect(post.comments[0]?.body).toContain("@​someone")
  expect(post.comments[0]?.body).not.toContain("<!--")
  expect(post.summary).toContain("Reviewed 2 changed files. 1 findings are attached")
  expect(post.summary).toContain("- src/a.ts:3 — Gone")
})

test("a CI job's check follows the job and whether the PR moved on", () => {
  expect(ciCheckOutcome({ status: "completed", exitCode: 0 }, false).conclusion).toBe("success")
  expect(ciCheckOutcome({ status: "completed", exitCode: 0 }, true).conclusion).toBe("cancelled")
  expect(ciCheckOutcome({ status: "completed", exitCode: 2 }, false)).toEqual({
    conclusion: "failure",
    summary: "Verification exited with code 2. See the Vex project run.",
  })
  expect(ciCheckOutcome({ status: "failed", exitCode: null }, false).summary).toContain(
    "did not complete verification",
  )
})
