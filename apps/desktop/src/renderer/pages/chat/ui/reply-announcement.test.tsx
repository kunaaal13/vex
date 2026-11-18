import { afterEach, expect, test } from "bun:test"

import { cleanup, render } from "@testing-library/react"
import type { ChatMessage } from "@vex/core/chat/messages"

import { ReplyAnnouncement } from "./reply-announcement"

afterEach(cleanup)

function reply(status: ChatMessage["status"]): ChatMessage {
  return {
    threadId: 1,
    turnId: 1,
    role: "assistant",
    text: "On it.",
    status,
    firstSeq: 2,
    lastSeq: 3,
  }
}

test("an opened conversation says nothing until the bot is asked", () => {
  const view = render(<ReplyAnnouncement messages={[reply("done")]} name="Scout" />)

  expect(view.getByRole("status").textContent).toBe("")
})

test("opening a conversation mid-reply announces the start", () => {
  const view = render(<ReplyAnnouncement messages={[reply("streaming")]} name="Scout" />)

  expect(view.getByRole("status").textContent).toBe("Scout is replying")
})

test("a reply already streaming when the chat opens still says when it finishes", () => {
  const view = render(<ReplyAnnouncement messages={[reply("streaming")]} name="Scout" />)

  view.rerender(<ReplyAnnouncement messages={[reply("done")]} name="Scout" />)
  expect(view.getByRole("status").textContent).toBe("Scout finished replying")
})

test("a reply start and finish are announced", () => {
  const view = render(<ReplyAnnouncement messages={[]} name="Scout" />)

  view.rerender(<ReplyAnnouncement messages={[reply("streaming")]} name="Scout" />)
  expect(view.getByRole("status").textContent).toBe("Scout is replying")

  view.rerender(<ReplyAnnouncement messages={[reply("done")]} name="Scout" />)
  expect(view.getByRole("status").textContent).toBe("Scout finished replying")
})

test("a failure leaves the alarm to its own alert", () => {
  const view = render(<ReplyAnnouncement messages={[reply("streaming")]} name="Scout" />)

  view.rerender(<ReplyAnnouncement messages={[reply("error")]} name="Scout" />)
  expect(view.getByRole("status").textContent).toBe("")
})

test("the region keeps only the bot's own turns in view", () => {
  const asked: ChatMessage = {
    threadId: 1,
    turnId: 2,
    role: "user",
    text: "And then?",
    status: "done",
    firstSeq: 4,
    lastSeq: 4,
  }
  const view = render(<ReplyAnnouncement messages={[]} name="Scout" />)

  view.rerender(<ReplyAnnouncement messages={[reply("streaming")]} name="Scout" />)
  view.rerender(<ReplyAnnouncement messages={[reply("streaming"), asked]} name="Scout" />)
  expect(view.getByRole("status").textContent).toBe("Scout is replying")
})
