import { describe, expect, test } from "bun:test"

import { MAX_CONTINUATIONS, nextContinuation, stallReason, type TurnEnding } from "./stall"

function ending(patch: Partial<TurnEnding>): TurnEnding {
  return {
    reply: "",
    toolAfterReply: false,
    plan: null,
    userDeclined: false,
    endedOnReaction: false,
    questionUnanswered: false,
    ...patch,
  }
}

describe("stallReason", () => {
  test("a question nobody answered ends the turn, even when it ended on the call", () => {
    expect(stallReason(ending({ toolAfterReply: true, questionUnanswered: true }))).toBeNull()

    expect(
      stallReason(ending({ reply: "Let me check the weather there.", questionUnanswered: true })),
    ).toBeNull()
  })

  test("a turn that ends on a reaction answered with it", () => {
    expect(stallReason(ending({ toolAfterReply: true }))).toBe("silent")
    expect(stallReason(ending({ toolAfterReply: true, endedOnReaction: true }))).toBeNull()
  })

  test("a finished answer is not a stall", () => {
    expect(stallReason(ending({ reply: "The build passes and the PR is open." }))).toBeNull()
    expect(stallReason(ending({ reply: "I'll keep that in mind." }))).toBeNull()
  })

  test("open plan steps left", () => {
    const plan = [
      { content: "Read the logs", status: "completed" as const },
      { content: "Fix the parser", status: "in_progress" as const },
    ]

    expect(stallReason(ending({ reply: "Read the logs.", plan }))).toBe("plan")
    const done = [
      { content: "Read the logs", status: "completed" as const },
      { content: "Fix the parser", status: "completed" as const },
    ]

    expect(stallReason(ending({ reply: "All done.", plan: done }))).toBeNull()
  })

  test("an announce-only last line", () => {
    expect(stallReason(ending({ reply: "Found the config.\n\nLet me check the logs next." }))).toBe(
      "announce",
    )
    expect(stallReason(ending({ reply: "Now I'll run the tests:" }))).toBe("announce")
    expect(stallReason(ending({ reply: "**Let me query the connector.**" }))).toBe("announce")
  })

  test("a bare question asking leave to continue", () => {
    expect(stallReason(ending({ reply: "Step 1 is done. Shall I continue?" }))).toBe("permission")
    expect(stallReason(ending({ reply: "Step 1 is done.\n\nShall I continue?" }))).toBe(
      "permission",
    )
    expect(stallReason(ending({ reply: "Want me to proceed with the rest?" }))).toBe("permission")
    // Leave for a particular action is a real question.
    expect(
      stallReason(ending({ reply: "Should I proceed with deleting the old branch?" })),
    ).toBeNull()
    expect(stallReason(ending({ reply: "Which file should I edit?" }))).toBeNull()
  })

  test("tool calls with no words after them", () => {
    expect(stallReason(ending({ reply: "Looking now.", toolAfterReply: true }))).toBe("silent")
    expect(stallReason(ending({ reply: "", toolAfterReply: true }))).toBe("silent")
  })

  test("waiting phrases and the user's own refusals block it", () => {
    const plan = [{ content: "Deploy", status: "pending" as const }]

    expect(stallReason(ending({ reply: "Ready to deploy once you approve.", plan }))).toBeNull()
    expect(stallReason(ending({ reply: "I'll check the results tomorrow." }))).toBeNull()
    expect(stallReason(ending({ reply: "Tell me when you're ready. Let me know." }))).toBeNull()
    expect(stallReason(ending({ reply: "Let me check the logs.", userDeclined: true }))).toBeNull()
  })
})

describe("nextContinuation", () => {
  test("counts continuations per request, up to the cap", () => {
    const first = nextContinuation(7, "user-msg-1")

    expect(first).toEqual({ clientId: "continue:7:1", count: 1 })

    const second = nextContinuation(8, first?.clientId ?? null)

    expect(second).toEqual({ clientId: "continue:7:2", count: 2 })
    expect(MAX_CONTINUATIONS).toBe(2)
    expect(nextContinuation(9, second?.clientId ?? null)).toBeNull()
  })
})
