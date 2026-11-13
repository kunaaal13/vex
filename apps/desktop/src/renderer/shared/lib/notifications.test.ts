import { describe, expect, test } from "bun:test"

import { noticeHidden } from "./notifications"

const chat = { botId: 1, threadId: 2 }

describe("noticeHidden", () => {
  test("a turn's notice stays off screen only while its chat is in front", () => {
    const turn = { kind: "update", chat }

    expect(noticeHidden(turn, true, chat)).toBe(true)
    expect(noticeHidden(turn, true, { botId: 1, threadId: 3 })).toBe(false)
    expect(noticeHidden(turn, true, null)).toBe(false)
    expect(noticeHidden(turn, false, chat)).toBe(false)
  })

  test("other notices hide whenever the window is in front; the test always shows", () => {
    expect(noticeHidden({ kind: "needs-you" }, true, null)).toBe(true)
    expect(noticeHidden({ kind: "needs-you" }, false, null)).toBe(false)
    expect(noticeHidden({ kind: "test" }, true, null)).toBe(false)
  })
})
