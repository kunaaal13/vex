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
