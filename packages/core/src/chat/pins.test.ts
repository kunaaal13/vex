import { describe, expect, test } from "bun:test"

import { PIN_EXCERPT_CHARS, type PinCandidate, pinExcerpt, pinTarget } from "./pins"

const messages: PinCandidate[] = [
  { seq: 1, role: "user", text: "Book the flight to Lisbon" },
  { seq: 4, role: "assistant", text: "Booked: TAP 123,\nseat 14C." },
  { seq: 9, role: "user", text: "Thanks!" },
  { seq: 12, role: "assistant", text: "Anything else?" },
]

describe("pinTarget", () => {
  test("without a quote, pins the user's newest message", () => {
    expect(pinTarget(messages, undefined)?.seq).toBe(9)
    expect(pinTarget(messages, "  ")?.seq).toBe(9)
  })

  test("a quote picks the newest message containing it, in any case and spacing", () => {
    expect(pinTarget(messages, "tap 123, seat")?.seq).toBe(4)
    expect(pinTarget(messages, "lisbon")?.seq).toBe(1)
  })

  test("a quote that matches nothing pins nothing", () => {
    expect(pinTarget(messages, "Porto")).toBeUndefined()
    expect(pinTarget([], undefined)).toBeUndefined()
  })
})

describe("pinExcerpt", () => {
  test("keeps short text on one line", () => {
    expect(pinExcerpt("Booked:\n\n  seat 14C ")).toBe("Booked: seat 14C")
  })

  test("cuts long text with an ellipsis", () => {
    const excerpt = pinExcerpt("a".repeat(PIN_EXCERPT_CHARS + 50))

    expect(excerpt).toHaveLength(PIN_EXCERPT_CHARS)
    expect(excerpt.endsWith("…")).toBe(true)
  })
})
