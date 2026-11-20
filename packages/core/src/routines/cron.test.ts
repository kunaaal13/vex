import { describe, expect, test } from "bun:test"

import { cronError, parseCron } from "./cron"
import { describeSchedule, nextRunAt } from "./schedule"

const at = (iso: string) => Date.parse(iso)
const cron = (expression: string) => ({ kind: "cron" as const, expression })

describe("cron schedules", () => {
  test("weekdays at 09:30 on the routine's clock", () => {
    // Fri 2026-11-13 10:00 in Kolkata (04:30 UTC): the next run is Monday 09:30 there.
    const next = nextRunAt(cron("30 9 * * 1-5"), "Asia/Kolkata", at("2026-11-13T04:30:00Z"))

    expect(next).toBe(at("2026-11-16T04:00:00Z"))
  })

  test("steps, lists and names", () => {
    expect(parseCron("*/15 8-10 * JAN,dec SUN").minutes).toEqual([0, 15, 30, 45])
    expect([...parseCron("0 12 * jan,DEC 7").weekdays]).toEqual([0])
    expect(nextRunAt(cron("0 */6 * * *"), "UTC", at("2026-11-11T07:00:00Z"))).toBe(
      at("2026-11-11T12:00:00Z"),
    )
  })

  test("both day fields restricted: either matches, like Vixie cron", () => {
    // The 1st of the month or any Monday; after Sat 2026-11-28 the next is Mon 30th.
    expect(nextRunAt(cron("0 9 1 * MON"), "UTC", at("2026-11-28T10:00:00Z"))).toBe(
      at("2026-11-30T09:00:00Z"),
    )
  })

  test("a day field starting with * stays unrestricted, so the other day field decides", () => {
    // Tue 2026-11-24 10:00: `*/1` days on Mondays only waits for Mon 30th, like `*`.
    expect(nextRunAt(cron("0 9 */1 * MON"), "UTC", at("2026-11-24T10:00:00Z"))).toBe(
      at("2026-11-30T09:00:00Z"),
    )
    expect(nextRunAt(cron("0 9 1 * */1"), "UTC", at("2026-11-24T10:00:00Z"))).toBe(
      at("2026-12-01T09:00:00Z"),
    )
    // A stepped star still limits days: odd days that are Mondays (Vixie ANDs them).
    expect(nextRunAt(cron("0 9 */2 * MON"), "UTC", at("2026-11-24T10:00:00Z"))).toBe(
      at("2026-12-07T09:00:00Z"),
    )
  })

  test("29 February waits for a leap year; an impossible date never runs", () => {
    expect(nextRunAt(cron("0 0 29 2 *"), "UTC", at("2026-03-01T00:00:00Z"))).toBe(
      at("2028-02-29T00:00:00Z"),
    )
    expect(nextRunAt(cron("0 0 31 2 *"), "UTC", at("2026-03-01T00:00:00Z"))).toBeNull()
  })

  test("rejects bad expressions with a reason, and runs closer than 5 minutes", () => {
    expect(cronError("0 9 * *")).toContain("five fields")
    expect(cronError("61 9 * * *")).toContain("minute")
    expect(cronError("* * * * *")).toContain("5 minutes")
    expect(cronError("*/2 * * * *")).toContain("5 minutes")
    expect(cronError("0,58 * * * *")).toContain("5 minutes")
    expect(cronError("*/5 * * * *")).toBeNull()
    expect(cronError("0 9 * * mon-fri")).toBeNull()
  })

  test("describes itself", () => {
    expect(describeSchedule(cron("0 9 * * 1"))).toBe("Custom schedule (0 9 * * 1)")
  })
})
