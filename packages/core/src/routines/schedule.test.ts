import { describe, expect, test } from "bun:test"

import { describeSchedule, nextRunAt, upcomingRuns } from "./schedule"

const at = (iso: string) => Date.parse(iso)

describe("upcomingRuns", () => {
  test("lists the next three runs after now", () => {
    expect(
      upcomingRuns({ kind: "daily", time: "09:00" }, null, "UTC", at("2026-11-11T10:00:00Z")),
    ).toEqual([at("2026-11-12T09:00:00Z"), at("2026-11-13T09:00:00Z"), at("2026-11-14T09:00:00Z")])
  })

  test("starts from the stored next run when it is still ahead", () => {
    expect(
      upcomingRuns(
        { kind: "every", hours: 4 },
        null,
        "UTC",
        at("2026-11-11T10:00:00Z"),
        at("2026-11-11T11:30:00Z"),
      ),
    ).toEqual([at("2026-11-11T11:30:00Z"), at("2026-11-11T15:30:00Z"), at("2026-11-11T19:30:00Z")])
  })

  test("ignores a stored next run that already passed", () => {
    expect(
      upcomingRuns(
        { kind: "daily", time: "09:00" },
        null,
        "UTC",
        at("2026-11-11T10:00:00Z"),
        at("2026-11-11T09:00:00Z"),
      )[0],
    ).toBe(at("2026-11-12T09:00:00Z"))
  })

  test("moves runs inside quiet hours to their end", () => {
    expect(
      upcomingRuns(
        { kind: "daily", time: "09:00" },
        { start: "08:00", end: "10:00" },
        "UTC",
        at("2026-11-11T10:00:00Z"),
      ),
    ).toEqual([at("2026-11-12T10:00:00Z"), at("2026-11-13T10:00:00Z"), at("2026-11-14T10:00:00Z")])
  })

  test("keeps local time across a DST change", () => {
    expect(
      upcomingRuns(
        { kind: "daily", time: "09:00" },
        null,
        "America/New_York",
        at("2026-10-31T00:00:00Z"),
      ),
    ).toEqual([at("2026-10-31T13:00:00Z"), at("2026-11-01T14:00:00Z"), at("2026-11-02T14:00:00Z")])
  })

  test("an unknown timezone has no runs", () => {
    expect(upcomingRuns({ kind: "daily", time: "09:00" }, null, "Mars/Olympus", 0)).toEqual([])
  })
})

describe("describeSchedule", () => {
  test("names every kind", () => {
    expect(describeSchedule({ kind: "minutes", minutes: 15 })).toBe("Every 15 minutes")
    expect(describeSchedule({ kind: "every", hours: 1 })).toBe("Every hour")
    expect(describeSchedule({ kind: "weekly", day: 1, time: "08:00" })).toBe("Mondays at 08:00")
  })
})

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())

describe("monthly and one-off schedules", () => {
  test("monthly runs on its day, or a short month's last day", () => {
    const schedule = { kind: "monthly", day: 31, time: "09:00" } as const

    expect(iso(nextRunAt(schedule, "UTC", Date.UTC(2026, 0, 31, 10)))).toBe(
      "2026-02-28T09:00:00.000Z",
    )
    expect(iso(nextRunAt(schedule, "UTC", Date.UTC(2026, 11, 31, 10)))).toBe(
      "2027-01-31T09:00:00.000Z",
    )
    expect(
      iso(
        nextRunAt({ kind: "monthly", day: 5, time: "09:30" }, "Asia/Kolkata", Date.UTC(2026, 3, 1)),
      ),
    ).toBe("2026-04-05T04:00:00.000Z")
  })

  test("once runs runAt its moment and never again", () => {
    const schedule = { kind: "once", date: "2026-12-01", time: "09:00" } as const
    const runAt = Date.UTC(2026, 11, 1, 9)

    expect(nextRunAt(schedule, "UTC", runAt - 1)).toBe(runAt)
    expect(nextRunAt(schedule, "UTC", runAt)).toBeNull()
    expect(upcomingRuns(schedule, null, "UTC", runAt - 1)).toEqual([runAt])
  })

  test("they describe themselves", () => {
    expect(describeSchedule({ kind: "monthly", day: 22, time: "08:00" })).toBe(
      "Monthly on the 22nd at 08:00",
    )
    expect(describeSchedule({ kind: "once", date: "2026-12-01", time: "09:00" })).toBe(
      "Once, on 2026-12-01 at 09:00",
    )
  })
})
