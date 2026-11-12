import { describe, expect, test } from "bun:test"

import { answersMessage, blockedText, requestText, sentText, shortTaskId } from "./delegation"

describe("async delegation text", () => {
  test("short task ids keep the call's tail, word characters only", () => {
    expect(shortTaskId("42:toolu_01ABCDEFGH")).toBe("ABCDEFGH")
  })

  test("the request asks for a final Status / Result / Evidence answer", () => {
    const text = requestText("Scout", "Find the release date")

    expect(text).toStartWith("Scout (another of the user's bots) asks.")
    expect(text).toContain("Status: done | partial | blocked")
    expect(text).toEndWith("Find the release date")
  })

  test("the tool result says the answer comes later", () => {
    expect(sentText("Scout", "7:call_12345678")).toContain("task 12345678")
  })

  test("one answer gets the singular lead and its text", () => {
    const message = answersMessage([
      { taskId: "1:aaaaaaaa", botName: "Scout", outcome: "answered", text: "Status: done" },
    ])

    expect(message).toStartWith("[The answer to what you asked another bot.")
    expect(message).toContain("## Scout · task aaaaaaaa\n\nStatus: done")
  })

  test("several answers come together; blocked and empty ones say so", () => {
    const message = answersMessage([
      { taskId: "1:aaaaaaaa", botName: "Scout", outcome: "answered", text: "found it" },
      { taskId: "1:bbbbbbbb", botName: "Writer", outcome: "blocked", text: "" },
    ])

    expect(message).toStartWith("[The answers to what you asked other bots.")
    expect(message).toContain("## Writer · task bbbbbbbb (blocked)")
    expect(message).toContain(
      blockedText("Writer gave no answer.", "Ask Writer again, more directly."),
    )
  })
})
