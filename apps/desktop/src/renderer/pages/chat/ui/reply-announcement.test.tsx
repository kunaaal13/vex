import { afterEach, expect, test } from "bun:test"

import { cleanup, render, waitFor } from "@testing-library/react"
import type { ChatMessage } from "@vex/core/chat/messages"
import type { TurnTime } from "@vex/core/chat/turn-times"

import { ReplyAnnouncement } from "./reply-announcement"

afterEach(cleanup)

const running: TurnTime = {
  turnId: 1,
  startedAt: 0,
  endedAt: null,
  lastSeq: 3,
  failed: false,
}

const finished = { ...running, endedAt: 1 }
const failed = { ...finished, failed: true }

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
  const view = render(<ReplyAnnouncement messages={[reply("done")]} name="Scout" turn={finished} />)

  expect(view.getByRole("status").textContent).toBe("")
})

test("opening a conversation mid-reply announces the start", async () => {
  const view = render(
    <ReplyAnnouncement messages={[reply("streaming")]} name="Scout" turn={running} />,
  )

  await waitFor(() => expect(view.getByRole("status").textContent).toBe("Scout is replying"))
})

test("a reply already streaming when the chat opens still says when it finishes", async () => {
  const view = render(
    <ReplyAnnouncement messages={[reply("streaming")]} name="Scout" turn={running} />,
  )

  await waitFor(() => expect(view.getByRole("status").textContent).toBe("Scout is replying"))
  view.rerender(<ReplyAnnouncement messages={[reply("done")]} name="Scout" turn={finished} />)
  expect(view.getByRole("status").textContent).toBe("Scout finished replying")
})

test("a reply start and finish are announced", async () => {
  const view = render(<ReplyAnnouncement messages={[]} name="Scout" turn={running} />)

  await waitFor(() => expect(view.getByRole("status").textContent).toBe("Working"))
  view.rerender(<ReplyAnnouncement messages={[reply("streaming")]} name="Scout" turn={running} />)
  expect(view.getByRole("status").textContent).toBe("Scout is replying")

  view.rerender(<ReplyAnnouncement messages={[reply("done")]} name="Scout" turn={finished} />)
  expect(view.getByRole("status").textContent).toBe("Scout finished replying")
})

test("a failure leaves the alarm to its own alert", async () => {
  const view = render(
    <ReplyAnnouncement messages={[reply("streaming")]} name="Scout" turn={running} />,
  )

  await waitFor(() => expect(view.getByRole("status").textContent).toBe("Scout is replying"))
  view.rerender(<ReplyAnnouncement messages={[reply("error")]} name="Scout" turn={failed} />)
  expect(view.getByRole("status").textContent).toBe("")
})

test("steering closes a bubble but keeps the reply announcement", async () => {
  const asked: ChatMessage = {
    threadId: 1,
    turnId: 1,
    role: "user",
    text: "And then?",
    status: "done",
    firstSeq: 4,
    lastSeq: 4,
  }
  const view = render(<ReplyAnnouncement messages={[]} name="Scout" turn={running} />)

  view.rerender(<ReplyAnnouncement messages={[reply("streaming")]} name="Scout" turn={running} />)
  await waitFor(() => expect(view.getByRole("status").textContent).toBe("Scout is replying"))
  view.rerender(<ReplyAnnouncement messages={[reply("done"), asked]} name="Scout" turn={running} />)
  expect(view.getByRole("status").textContent).toBe("Scout is replying")
})
