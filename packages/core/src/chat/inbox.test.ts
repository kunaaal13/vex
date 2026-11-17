import { describe, expect, test } from "bun:test"

import type { InboxItem } from "@vex/core/protocol/inbox"

import { INBOX_PREVIEW_CHARS, INBOX_DETAIL_CHARS, inboxCard, withoutCard } from "./inbox"

describe("inboxCard", () => {
  test("carries a question's choices", () => {
    expect(
      inboxCard({
        type: "approval",
        cardId: "c1",
        action: "ask_user",
        detail: "Which plan?",
        input: { question: "Which plan?", options: [{ label: "A" }], allowOther: false },
      }),
    ).toEqual({
      id: "c1",
      action: "ask_user",
      detail: "Which plan?",
      choices: { options: [{ label: "A" }], allowOther: false },
    })
  })

  test("carries a call's preview, and no choices for other input", () => {
    expect(
      inboxCard({
        type: "approval",
        cardId: "c3",
        action: "vector_create_bot",
        detail: "Create a bot",
        input: { name: "Scout" },
        preview: { kind: "command", command: "ls" },
      }),
    ).toEqual({
      id: "c3",
      action: "vector_create_bot",
      detail: "Create a bot",
      preview: { kind: "command", command: "ls" },
    })
  })

  test("leaves out a preview too big to broadcast and clips the detail", () => {
    const card = inboxCard({
      type: "approval",
      cardId: "c2",
      action: "edit",
      detail: "x".repeat(INBOX_DETAIL_CHARS * 2),
      preview: {
        kind: "diff",
        diffs: [{ path: "a.ts", oldText: "", newText: "y".repeat(INBOX_PREVIEW_CHARS) }],
      },
    })

    expect(card.preview).toBeUndefined()
    expect(card.detail.length).toBe(INBOX_DETAIL_CHARS)
  })
})

function item(cardId: string | null): InboxItem {
  const base: InboxItem = {
    kind: "card",
    botId: 1,
    threadId: 2,
    threadTitle: "Chat",
    text: "Wants to use Fetch",
    at: 1,
  }

  if (cardId) base.card = { id: cardId, action: "web_fetch", detail: "" }

  return base
}

describe("withoutCard", () => {
  test("drops only the answered card's item", () => {
    const items = [item("a"), item("b"), item(null)]

    expect(withoutCard(items, "a").map((entry) => entry.card?.id ?? null)).toEqual(["b", null])
  })
})
