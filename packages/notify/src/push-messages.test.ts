import { expect, test } from "bun:test"

import { approvalNotice, chatNotice, deskNotice, noticeBotId, testNotice } from "./push-messages"

test("noticeBotId names the bot behind an approval or a chat reply, and nothing else", () => {
  const bot = { id: 7, name: "Ada" }

  expect(noticeBotId(approvalNotice(bot, "shell", "c1", false))).toBe(7)
  expect(noticeBotId(chatNotice(bot, { threadId: 1, turnId: 2, failed: false }, "hi"))).toBe(7)
  expect(noticeBotId(deskNotice(bot, { id: "d1", title: "t", why: "w" }))).toBeNull()
  expect(noticeBotId(testNotice("x"))).toBeNull()
})
