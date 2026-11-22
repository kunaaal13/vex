import { expect, test } from "bun:test"

import type { RoutineRun } from "@vex/core/routines/schema"
import { renderToStaticMarkup } from "react-dom/server"

import { RecentRuns } from "./recent-runs"

test("recent runs keep every outcome and reason readable without status colors", () => {
  const outcomes: RoutineRun["outcome"][] = [
    "messaged",
    "quiet",
    "failed",
    "skipped",
    "unchanged",
    "baseline",
    "blocked",
    "watch_failed",
  ]
  const runs = outcomes.map((outcome, index) => ({
    at: index + 1,
    outcome,
    note: `Reason ${index}`,
  }))
  const html = renderToStaticMarkup(<RecentRuns runs={runs} />)

  for (const label of [
    "Messaged you",
    "Nothing to report",
    "Couldn't finish",
    "Skipped",
    "Watch unchanged",
    "Watch baseline saved",
    "Action blocked by rules",
    "Watch check failed",
  ]) {
    expect(html.replaceAll("&#x27;", "'")).toContain(label)
  }

  for (const [index] of outcomes.entries()) expect(html).toContain(`Reason ${index}`)

  expect(html).toContain("<summary")
  expect(html).toContain("group-open:rotate-90")
  expect(html).toContain("focus-visible:focus-ring")
  expect(html).not.toMatch(/bg-(success|warning|destructive)/)
})

test("no run history renders no disclosure", () => {
  expect(renderToStaticMarkup(<RecentRuns runs={[]} />)).toBe("")
})
