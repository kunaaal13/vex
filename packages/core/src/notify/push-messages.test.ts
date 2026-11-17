import { expect, test } from "bun:test"

import {
  approvalNotice,
  chatNotice,
  deskNotice,
  noticeBotId,
  progressNotice,
  testNotice,
} from "./push-messages"

test("noticeBotId names the bot behind an approval or a chat reply, and nothing else", () => {
  const bot = { id: 7, name: "Ada" }

  expect(noticeBotId(approvalNotice(bot, "shell", "c1", false))).toBe(7)
  expect(noticeBotId(chatNotice(bot, { threadId: 1, turnId: 2, failed: false }, "hi"))).toBe(7)
  expect(noticeBotId(progressNotice(bot, { threadId: 1, callId: "c2" }, "half done"))).toBe(7)
  expect(noticeBotId(deskNotice(bot, { id: "d1", title: "t", why: "w" }))).toBeNull()
  expect(noticeBotId(testNotice("x"))).toBeNull()
})

test("test notices use the supplied event identity without changing their notification tag", () => {
  expect(testNotice("check-1")).toEqual({
    eventId: "test:check-1",
    kind: "test",
    title: "Vex notifications are on",
    body: "You will hear from your bots when they need you.",
    url: "/settings/notifications",
    tag: "test",
  })
  expect(testNotice("check-1")).toEqual(testNotice("check-1"))
  expect(testNotice("check-2").eventId).toBe("test:check-2")
})

test("a progress notice is a muted-able update that the turn's own notice replaces", () => {
  const notice = progressNotice(
    { id: 7, name: "Ada" },
    { threadId: 3, callId: "c9" },
    "**Half** done",
  )

  expect(notice.kind).toBe("update")
  expect(notice.body).toBe("Half done")
  expect(notice.tag).toBe(
    chatNotice({ id: 7, name: "Ada" }, { threadId: 3, turnId: 1, failed: false }, "").tag,
  )
})
