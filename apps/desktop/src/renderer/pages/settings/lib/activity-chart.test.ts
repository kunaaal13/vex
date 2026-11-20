import { describe, expect, test } from "bun:test"

import { activityTotals, axisTop, chartDays } from "./activity-chart"

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 20, 15)

describe("chartDays", () => {
  test("gives every UTC day the window touches a column, with no turns where the ledger has none", () => {
    const days = chartDays({
      since: NOW - 3 * DAY,
      until: NOW,
      days: [
        { day: "2026-11-18", turns: 4, inputTokens: 100, outputTokens: 20 },
        { day: "2026-11-20", turns: 1, inputTokens: 5, outputTokens: 1 },
      ],
    })

    expect(days).toEqual([
      { day: "2026-11-17", turns: 0, tokens: 0 },
      { day: "2026-11-18", turns: 4, tokens: 120 },
      { day: "2026-11-19", turns: 0, tokens: 0 },
      { day: "2026-11-20", turns: 1, tokens: 6 },
    ])
  })

  test("a window ending at midnight does not add the empty day after it", () => {
    const midnight = Date.UTC(2026, 10, 20)

    expect(chartDays({ since: midnight - 2 * DAY, until: midnight, days: [] })).toEqual([
      { day: "2026-11-18", turns: 0, tokens: 0 },
      { day: "2026-11-19", turns: 0, tokens: 0 },
    ])
  })
})

describe("axisTop", () => {
  test("rounds the tallest column up to a clean number", () => {
    expect(axisTop(0)).toBe(1)
    expect(axisTop(3)).toBe(3)
    expect(axisTop(7)).toBe(10)
    expect(axisTop(12)).toBe(20)
    expect(axisTop(240)).toBe(250)
    expect(axisTop(1_234)).toBe(2_000)
  })
})

test("activityTotals sums turns and tokens across the window", () => {
  expect(
    activityTotals([
      { day: "2026-11-18", turns: 4, tokens: 120 },
      { day: "2026-11-19", turns: 1, tokens: 6 },
    ]),
  ).toEqual({ turns: 5, tokens: 126 })
})
