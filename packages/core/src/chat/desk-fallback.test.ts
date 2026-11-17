import { describe, expect, test } from "bun:test"

import { PostDeskCardInput } from "@vex/core/protocol/desk"

import { type BackgroundEnd, fallbackCard, fallbackCardNeeded, routineFailureCard } from "./desk"

const ran: BackgroundEnd = {
  ok: true,
  silent: false,
  reply: "Two new issues need triage.",
  posted: false,
  waiting: false,
  interactive: false,
  deskAllowed: true,
}

describe("fallbackCardNeeded", () => {
  test("a background reply with no card of its own gets one", () => {
    expect(fallbackCardNeeded(ran)).toBe(true)
  })

  test("not when the bot posted a card, or its rules keep it off the Desk", () => {
    expect(fallbackCardNeeded({ ...ran, posted: true })).toBe(false)
    expect(fallbackCardNeeded({ ...ran, deskAllowed: false })).toBe(false)
  })

  test("not for silent, empty, failed, waiting or in-chat runs", () => {
    expect(fallbackCardNeeded({ ...ran, silent: true })).toBe(false)
    expect(fallbackCardNeeded({ ...ran, reply: "  " })).toBe(false)
    expect(fallbackCardNeeded({ ...ran, ok: false })).toBe(false)
    expect(fallbackCardNeeded({ ...ran, waiting: true })).toBe(false)
    expect(fallbackCardNeeded({ ...ran, interactive: true })).toBe(false)
  })
})

describe("fallback and failure cards", () => {
  test("an fyi card: source as title, reply as plain text, no actions", () => {
    const card = fallbackCard("Morning digest", `## Today\n\n- **Ship** it\n${"x".repeat(700)}`)

    expect(card.title).toBe("Morning digest")
    expect(card.found.startsWith("Today\n\nShip it")).toBe(true)
    expect(card.found.length).toBeLessThanOrEqual(600)
    expect(card.actions).toEqual([])
    expect(PostDeskCardInput.safeParse(card).success).toBe(true)
  })

  test("a failed routine run waits on the user with a way to run it again", () => {
    const card = routineFailureCard(
      { name: "Inbox sweep", prompt: "Sweep my inbox" },
      "Claude Code is signed out. (signin)",
    )

    expect(card.title).toBe("Inbox sweep failed")
    expect(card.found).toBe("Claude Code is signed out. (signin)")
    expect(card.actions).toHaveLength(1)
    expect(card.actions[0]?.prompt).toContain("Sweep my inbox")
    expect(PostDeskCardInput.safeParse(card).success).toBe(true)
  })

  test("an empty error still says what happened", () => {
    expect(routineFailureCard({ name: "R", prompt: "p" }, "").found).toBe(
      "The run ended in an error.",
    )
  })
})
