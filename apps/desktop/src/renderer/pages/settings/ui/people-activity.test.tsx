import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent, render, within } from "@testing-library/react"

import { ActivityReport, type ActivityReportData } from "./people-activity"

afterEach(cleanup)

const DAY = 86_400_000
const UNTIL = Date.UTC(2026, 10, 20, 15)

const report = (over: Partial<ActivityReportData> = {}): ActivityReportData => ({
  configured: true,
  available: true,
  reason: null,
  since: UNTIL - 2 * DAY,
  until: UNTIL,
  days: [
    { day: "2026-11-18", turns: 3, inputTokens: 900, outputTokens: 100 },
    { day: "2026-11-20", turns: 2, inputTokens: 400, outputTokens: 100 },
  ],
  people: [
    { userId: "u_one", turns: 4 },
    { userId: "u_gone", turns: 1 },
  ],
  ...over,
})

test("an instance without a ledger says how to turn it on, with no chart", () => {
  const view = render(
    <ActivityReport
      data={report({ configured: false, available: false })}
      names={new Map()}
      onRetry={() => {}}
    />,
  )

  expect(view.getByText(/Activity history is off on this Vex/)).toBeTruthy()
  expect(view.getByText(/ANALYTICS_DATABASE_URL/)).toBeTruthy()
  expect(view.queryByRole("table")).toBeNull()
})

test("a ledger that could not be read offers a retry", () => {
  const onRetry = mock(() => {})
  const view = render(
    <ActivityReport data={report({ available: false })} names={new Map()} onRetry={onRetry} />,
  )

  expect(view.getByRole("alert").textContent).toContain("could not be read")
  fireEvent.click(view.getByRole("button", { name: "Try again" }))
  expect(onRetry).toHaveBeenCalledTimes(1)
})

test("the chart totals the window, lists every day and names the most active people", () => {
  const view = render(
    <ActivityReport data={report()} names={new Map([["u_one", "Ada"]])} onRetry={() => {}} />,
  )

  expect(view.getByText("5 turns")).toBeTruthy()
  expect(view.getByText(/1\.5K tokens/)).toBeTruthy()

  const rows = within(view.getByRole("table")).getAllByRole("row")

  // The header, then each of the three days the window touches, the empty one included.
  expect(rows.map((row) => row.textContent)).toEqual([
    "DayTurnsTokens",
    "Nov 1831000",
    "Nov 1900",
    "Nov 202500",
  ])

  const busiest = within(view.getByRole("list", { name: "Most active people" }))

  expect(busiest.getByText("Ada")).toBeTruthy()
  expect(busiest.getByText("Former member")).toBeTruthy()
})
