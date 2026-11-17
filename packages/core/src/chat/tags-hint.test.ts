import { expect, test } from "bun:test"

import type { ChatMessage } from "./messages"
import { withTagHint } from "./tags"

test("tag hints annotate only the latest user message without mutating history", () => {
  const user: ChatMessage = {
    threadId: 1,
    turnId: 1,
    role: "user",
    text: "/guide",
    status: "done",
    firstSeq: 1,
    lastSeq: 1,
  }
  const assistant: ChatMessage = {
    ...user,
    role: "assistant",
    text: "Reply",
    firstSeq: 2,
    lastSeq: 2,
  }
  const history = [user, assistant]
  const result = withTagHint(history, { skills: ["guide"], servers: [] }, "Setup")

  expect(result[0]?.text).toBe(
    '/guide\n\n[The user tagged the skill "guide" (read its instructions before you start).]\n\nSetup',
  )
  expect(result[1]).toBe(assistant)
  expect(user.text).toBe("/guide")
  expect(withTagHint(history, { skills: [], servers: [] })).toBe(history)
  const noUser = [assistant]

  expect(withTagHint(noUser, { skills: [], servers: [] }, "Setup")).toBe(noUser)
})
