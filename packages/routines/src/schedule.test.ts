import { describe, expect, test } from "bun:test"

import { describeSchedule, upcomingRuns } from "./schedule"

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
