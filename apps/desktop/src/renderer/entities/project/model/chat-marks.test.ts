import { expect, test } from "bun:test"

import type { InboxItem } from "@kriyabot/protocol/inbox"

import { chatMarks } from "./chat-marks"

const chat = { botId: 1, threadId: 7, running: true, waiting: false }

const item = (kind: InboxItem["kind"], threadId = 7): InboxItem => ({
  kind,
  botId: 1,
  threadId,
  threadTitle: "t",
  text: "",
  at: 1,
})

test("the pushed Inbox wins once it is newer than the poll", () => {
  const fresh = { chatsAt: 1, inboxAt: 2 }

  expect(chatMarks(chat, [], fresh)).toEqual({ running: false, waiting: false })
  expect(chatMarks(chat, [item("working")], fresh)).toEqual({ running: true, waiting: false })
  expect(chatMarks(chat, [item("card")], fresh)).toEqual({ running: false, waiting: true })
  expect(chatMarks(chat, [item("working", 8)], fresh).running).toBe(false)
})

test("the poll's flags count while it is newer than the Inbox", () => {
  expect(chatMarks(chat, [], { chatsAt: 3, inboxAt: 2 })).toEqual({
    running: true,
    waiting: false,
  })
})
