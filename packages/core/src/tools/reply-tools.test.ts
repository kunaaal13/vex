import { describe, expect, test } from "bun:test"

import {
  prepareReaction,
  prepareReplies,
  prepareShow,
  prepareSkillSuggestion,
  saveAsSkillPrompt,
} from "./reply-tools"

describe("show", () => {
  test("takes the four block types and fills default tones", () => {
    const prepared = prepareShow({
      blocks: [
        {
          type: "stats",
          stats: [
            { label: "Open PRs", value: "12", delta: "+3" },
            { label: "Failing", value: "2" },
          ],
        },
        {
          type: "list",
          title: "Checks",
          rows: [
            { label: "build", verdict: { text: "Passing", tone: "good" } },
            { label: "lint", url: "https://example.com/run/1", verdict: { text: "Flaky" } },
          ],
        },
        { type: "callout", text: "Deploy is **frozen** until Monday." },
        { type: "actions", actions: [{ label: "Re-run lint" }] },
      ],
    })

    expect("blocks" in prepared).toBe(true)

    if (!("blocks" in prepared)) return

    expect(prepared.blocks).toHaveLength(4)
    expect(prepared.blocks[2]).toEqual({
      type: "callout",
      tone: "info",
      text: "Deploy is **frozen** until Monday.",
    })
    expect(prepared.blocks[1]).toMatchObject({
      rows: [{}, { verdict: { text: "Flaky", tone: "neutral" } }],
    })
  })

  test("refuses too many blocks, a lone stat and a non-http link, naming where", () => {
    const callout = { type: "callout", text: "x" }

    expect(prepareShow({ blocks: Array.from({ length: 7 }, () => callout) })).toHaveProperty(
      "error",
    )
    expect(
      prepareShow({ blocks: [{ type: "stats", stats: [{ label: "a", value: "1" }] }] }),
    ).toEqual({ error: expect.stringContaining("0.stats") })
    expect(
      prepareShow({
        blocks: [{ type: "list", rows: [{ label: "a", url: "javascript:alert(1)" }] }],
      }),
    ).toHaveProperty("error")
    expect(prepareShow({})).toHaveProperty("error")
  })

  test("refuses a button longer than a quick reply", () => {
    const label = "x".repeat(41)

    expect(prepareShow({ blocks: [{ type: "actions", actions: [{ label }] }] })).toHaveProperty(
      "error",
    )
  })
})

describe("suggest_replies", () => {
  test("takes 1 to 3 distinct replies of at most 40 characters, trimmed", () => {
    expect(prepareReplies({ replies: [" Yes, book it ", "Not now"] })).toEqual({
      replies: ["Yes, book it", "Not now"],
    })
    expect(prepareReplies({ replies: [] })).toHaveProperty("error")
    expect(prepareReplies({ replies: ["a", "b", "c", "d"] })).toHaveProperty("error")
    expect(prepareReplies({ replies: ["x".repeat(41)] })).toHaveProperty("error")
    expect(prepareReplies({ replies: ["Yes", "Yes"] })).toHaveProperty("error")
  })
})

describe("skill_suggest", () => {
  test("takes a dashed name and a reason", () => {
    expect(
      prepareSkillSuggestion({ name: "weekly-report", reason: "You ask every Monday" }),
    ).toEqual({ skill: { name: "weekly-report", reason: "You ask every Monday" } })
    expect(prepareSkillSuggestion({ name: "Weekly Report", reason: "x" })).toHaveProperty("error")
    expect(prepareSkillSuggestion({ name: "weekly-report" })).toHaveProperty("error")
  })

  test("the save prompt names the skill and asks for skill_save", () => {
    const prompt = saveAsSkillPrompt("weekly-report")

    expect(prompt).toContain("weekly-report")
    expect(prompt).toContain("skill_save")
  })
})

describe("react", () => {
  test("takes exactly one emoji, including joined sequences, flags and keycaps", () => {
    for (const emoji of ["👍", "👍🏽", "👩‍💻", "❤️", "🇵🇹", "1️⃣"]) {
      expect(prepareReaction({ emoji })).toEqual({ emoji })
    }
  })

  test("refuses text, two emoji and a missing emoji", () => {
    expect(prepareReaction({ emoji: "ok" })).toHaveProperty("error")
    expect(prepareReaction({ emoji: "👍👍" })).toHaveProperty("error")
    expect(prepareReaction({ emoji: "👍 thanks" })).toHaveProperty("error")
    expect(prepareReaction({ emoji: "1" })).toHaveProperty("error")
    expect(prepareReaction({})).toHaveProperty("error")
  })
})
