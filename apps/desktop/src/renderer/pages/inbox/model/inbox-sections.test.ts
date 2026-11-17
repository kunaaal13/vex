import { expect, test } from "bun:test"

import type { InboxEntry } from "@vex/core/protocol/inbox"

import { inboxFilterReady, inboxSections, inboxSourceAvailable } from "./inbox-sections"

test("a pinned approval stays in needs you with its answer, while other pins remain grouped", () => {
  const approval: InboxEntry = {
    kind: "card",
    botId: 1,
    threadId: 1,
    threadTitle: "Approval",
    text: "Choose",
    at: 1,
    pinned: true,
    card: { id: "one", action: "ask_user", detail: "Choose" },
  }
  const reply: InboxEntry = {
    kind: "unread",
    botId: 1,
    threadId: 2,
    threadTitle: "Reply",
    text: "Done",
    at: 2,
    pinned: true,
  }
  const { asks, sections } = inboxSections([approval, reply])

  expect(asks).toEqual([approval])
  expect(sections).toEqual([{ title: "Pinned", items: [reply] }])
})

test("a failed refresh keeps cached tracking mounted while an initial failure does not", () => {
  expect(inboxSourceAvailable(true, true)).toBe(true)
  expect(inboxSourceAvailable(false, true)).toBe(false)
  expect(inboxSourceAvailable(false, false)).toBe(true)
})

test("empty and count states wait for every source required by the filter", () => {
  const loadingDesk = { inbox: true, desk: false, commitments: true }

  expect(inboxFilterReady("all", loadingDesk)).toBe(false)
  expect(inboxFilterReady("needs", loadingDesk)).toBe(false)
  expect(inboxFilterReady("working", loadingDesk)).toBe(true)
  expect(inboxFilterReady("all", { inbox: true, desk: true, commitments: false })).toBe(false)
  expect(inboxFilterReady("commitments", { inbox: true, desk: true, commitments: false })).toBe(
    false,
  )
  expect(inboxFilterReady("all", { inbox: true, desk: true, commitments: true })).toBe(true)
})
