import { describe, expect, test } from "bun:test"

import {
  applyReview,
  parseReview,
  REVIEW_MAX_ADDS,
  reviewPrompt,
  reviewThreshold,
  userLines,
} from "./memory-review"

const NOW = Date.UTC(2026, 10, 11)

describe("memory review", () => {
  test("runs after 10, then 20, then every 40 turns", () => {
    expect([0, 1, 2, 5].map(reviewThreshold)).toEqual([10, 20, 40, 40])
  })

  test("lines the user wrote, or that predate the history, are the user's", () => {
    const owned = userLines([
      { body: "Old line", actor: "earlier" },
      { body: "Old line\n- 2026-01-01: bot fact", actor: "bot:1" },
      { body: "Old line\n- 2026-01-01: bot fact\nUser fact", actor: "user" },
    ])

    expect([...owned].toSorted()).toEqual(["Old line", "User fact"])
  })

  test("applies adds, updates and forgets to bot entries only", () => {
    const body = "User fact\n- 2026-01-01: likes tea\n- 2026-01-02: lives in Goa"

    const review = parseReview(
      'Sure: {"add":[{"text":"Works at Acme"},{"text":"likes tea"}],"update":[{"line":3,"text":"lives in Pune"},{"line":1,"text":"hacked"}],"forget":[{"line":2}]}',
    )

    expect(review).not.toBeNull()

    const applied = applyReview(
      body,
      review ?? { add: [], update: [], forget: [] },
      new Set(["User fact"]),
      NOW,
    )

    expect(applied.body.split("\n")).toEqual([
      "User fact",
      "- ~~2026-01-01: likes tea~~ (dropped by review)",
      "- 2026-11-11: lives in Pune",
      "- 2026-11-11: Works at Acme",
    ])
    expect(applied.changes).toBe(3)
  })

  test("caps adds, rejects unreadable output, marks the user's lines in the prompt", () => {
    const adds = Array.from({ length: 9 }, (_, index) => ({ text: `fact ${index}` }))
    const applied = applyReview("", { add: adds, update: [], forget: [] }, new Set(), NOW)

    expect(applied.changes).toBe(REVIEW_MAX_ADDS)
    expect(parseReview("no json here")).toBeNull()
    expect(reviewPrompt("User fact\n- bot", new Set(["User fact"]), "", "2026-11-11")).toContain(
      "1 [user]: User fact",
    )
  })
})
