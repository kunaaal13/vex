import { expect, test } from "bun:test"

import type { InboxItem } from "@vex/core/inbox/schema"

import { homeActivityTime, homeConversation } from "./home-bots"

function item(kind: InboxItem["kind"], threadId: number, at: number): InboxItem {
  return {
    kind,
    threadId,
    at,
    botId: 1,
    threadTitle: `Chat ${threadId}`,
    text: `Preview ${threadId}`,
  }
}

test("conversation selection prioritizes attention then work then failure then replies", () => {
  const entries = [
    item("unread", 4, 400),
    item("failed", 3, 300),
    item("working", 2, 200),
    item("card", 1, 100),
  ]

  expect(homeConversation(1, entries)?.item.threadId).toBe(1)
  expect(homeConversation(1, entries.slice(0, 3))?.item.threadId).toBe(2)
  expect(homeConversation(1, entries.slice(0, 2))?.item.threadId).toBe(3)
  expect(homeConversation(1, entries.slice(0, 1))?.item.threadId).toBe(4)
  expect(homeConversation(2, entries)).toBeNull()
  expect(homeConversation(1, [])).toBeNull()
})

test("attention kinds share a priority and use the newest timestamp", () => {
  const selected = homeConversation(1, [
    item("card", 1, 100),
    item("limit", 2, 300),
    item("routine", 3, 200),
  ])

  expect(selected?.item.threadId).toBe(2)
  expect(selected?.status).toBe("waiting")
  expect(selected?.label).toBe("Needs you")
})

test("equal timestamps choose the same destination regardless of source order", () => {
  const entries = [item("failed", 3, 100), item("failed", 2, 100)]

  expect(homeConversation(1, entries)?.item.threadId).toBe(2)
  expect(homeConversation(1, entries.toReversed())?.item.threadId).toBe(2)
  expect(homeConversation(1, entries)?.status).toBe("failed")
})

test("activity timestamps have compact deterministic ages and tolerate clock skew", () => {
  const now = 10 * 86_400_000

  expect(homeActivityTime(now + 1000, now)).toBe("Now")
  expect(homeActivityTime(now - 59_000, now)).toBe("Now")
  expect(homeActivityTime(now - 120_000, now)).toBe("2m")
  expect(homeActivityTime(now - 7_200_000, now)).toBe("2h")
  expect(homeActivityTime(now - 172_800_000, now)).toBe("2d")
})
