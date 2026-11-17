import { describe, expect, test } from "bun:test"

import { backgroundNotice, chatNotice, replyBody } from "./push-messages"
import { finalReply, turnNoticeNeeded } from "./turn-notice"

const bot = { id: 4, name: "Scout" }

describe("turnNoticeNeeded", () => {
  test("a finished turn tells the user once", () => {
    expect(turnNoticeNeeded({ waiting: false, silent: false, capped: false })).toBe(true)
  })

  test("not while other bots still work on it, nor when silent or capped", () => {
    expect(turnNoticeNeeded({ waiting: true, silent: false, capped: false })).toBe(false)
    expect(turnNoticeNeeded({ waiting: false, silent: true, capped: false })).toBe(false)
    expect(turnNoticeNeeded({ waiting: false, silent: false, capped: true })).toBe(false)
  })
})

describe("finalReply", () => {
  const messages = [
    { turnId: 1, role: "assistant" as const, text: "Older turn" },
    { turnId: 2, role: "user" as const, text: "Check the build" },
    { turnId: 2, role: "assistant" as const, text: "Looking…" },
    { turnId: 2, role: "assistant" as const, text: "  The build is **green**. " },
    { turnId: 2, role: "assistant" as const, text: "  " },
  ]

  test("is the turn's last message with words in it", () => {
    expect(finalReply(messages, 2)).toBe("The build is **green**.")
  })

  test("is empty when the turn said nothing", () => {
    expect(finalReply(messages, 3)).toBe("")
  })
})

describe("turn notices", () => {
  test("the body is the reply as plain text on one line, clipped", () => {
    const long = `## Summary\n\n**Done.** ${"word ".repeat(60)}`
    const body = replyBody(long)

    expect(body.startsWith("Summary Done. word")).toBe(true)
    expect(body.length).toBeLessThanOrEqual(160)
    expect(body.endsWith("…")).toBe(true)
  })

  test("a chat turn's notice names its chat and says when it failed", () => {
    const done = chatNotice(bot, { threadId: 7, turnId: 9, failed: false }, "All *set*")
    const failed = chatNotice(bot, { threadId: 7, turnId: 9, failed: true }, "")

    expect(done).toMatchObject({
      eventId: "turn:4:7:9",
      subject: { kind: "chat", botId: 4, threadId: 7 },
      title: "Scout replied",
      body: "All set",
      url: "/bots/4?thread=7",
    })
    expect(failed.title).toBe("Scout · reply failed")
    expect(failed.body).toBe("Open the chat to try again.")
  })

  test("a background turn's notice shares the turn's event id", () => {
    const notice = backgroundNotice(
      bot,
      { label: "Daily", threadId: 7, turnId: 9 },
      "[PR](u) merged",
    )

    expect(notice.eventId).toBe("turn:4:7:9")
    expect(notice.title).toBe("Scout · Daily")
    expect(notice.body).toBe("PR merged")
  })
})
