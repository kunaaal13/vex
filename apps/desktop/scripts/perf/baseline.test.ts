import { describe, expect, test } from "bun:test"

import {
  type Baseline,
  baselineFrom,
  checkAgainst,
  formatCheck,
  limitOf,
  type ScenarioReport,
  summarizeRuns,
} from "./baseline"

const run = (openMs: number, rows: number): ScenarioReport[] => [
  { scenario: "open", data: { openMs, rows, found: true, elapsedMs: 1000, slowFrames: 3 } },
]

describe("summarizeRuns", () => {
  test("keeps checked numbers and reads their median and p95", () => {
    const summaries = summarizeRuns([run(100, 10), run(300, 10), run(200, 12)])

    expect([...summaries.keys()]).toEqual(["open.openMs", "open.rows"])
    expect(summaries.get("open.openMs")).toEqual({
      median: 200,
      p95: 300,
      min: 100,
      max: 300,
      deviation: 100,
    })
    expect(summaries.get("open.rows")?.median).toBe(10)
  })
})

describe("baselineFrom", () => {
  test("widens a noisy metric past its kind's floor and keeps steady ones at the floor", () => {
    const baseline = baselineFrom(
      summarizeRuns([run(100, 10), run(120, 10), run(110, 10), run(900, 10), run(105, 10)]),
      "test",
      5,
    )

    // A 10 ms deviation over a 110 ms median, times four and rounded up to 5%; the 900 ms outlier
    // moves neither.
    expect(baseline.metrics["open.openMs"]).toEqual({ median: 110, tolerance: 0.4, slack: 25 })
    expect(baseline.metrics["open.rows"]).toEqual({ median: 10, tolerance: 0.1, slack: 2 })
  })
})

describe("checkAgainst", () => {
  const baseline: Baseline = {
    machine: "test",
    runs: 3,
    metrics: {
      "open.openMs": { median: 200, tolerance: 0.25, slack: 25 },
      "open.rows": { median: 0, tolerance: 0.1, slack: 2 },
      "gone.count": { median: 1, tolerance: 0.1, slack: 2 },
    },
  }

  test("uses the slack when it allows more than the tolerance", () => {
    expect(limitOf({ median: 200, tolerance: 0.25, slack: 25 })).toBe(250)
    expect(limitOf({ median: 0, tolerance: 0.1, slack: 2 })).toBe(2)
  })

  test("fails a regressed or missing metric and reports a new one", () => {
    const summaries = summarizeRuns([
      [{ scenario: "open", data: { openMs: 251, rows: 2, added: 4 } }],
    ])
    const { rows, failed } = checkAgainst(baseline, summaries)
    const status = Object.fromEntries(rows.map((row) => [row.metric, row.status]))

    expect(failed).toBe(true)
    expect(status).toEqual({
      "open.openMs": "regressed",
      "open.rows": "ok",
      "gone.count": "missing",
      "open.added": "new",
    })
    expect(formatCheck(rows).split("\n")[2]).toStartWith("REGRESSED  open.openMs")
  })

  test("passes when every metric holds its budget", () => {
    const summaries = summarizeRuns([
      [
        { scenario: "open", data: { openMs: 250, rows: 1 } },
        { scenario: "gone", data: { count: 1 } },
      ],
    ])

    expect(checkAgainst(baseline, summaries).failed).toBe(false)
  })
})
