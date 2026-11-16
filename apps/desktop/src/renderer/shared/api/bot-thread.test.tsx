import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"

import { TestBotSocket } from "@/tests/bot-socket"

import { BotConnectionsContext } from "./bot-connection"
import { createBotSocketPool, type BotSocketPool } from "./bot-socket-pool"
import { useBotThread } from "./bot-thread"

const pools: BotSocketPool[] = []

afterEach(() => {
  cleanup()

  for (const pool of pools.splice(0)) pool.close()
})

function harness(markSeen = true) {
  const socket = new TestBotSocket()
  const pool = createBotSocketPool("alice", { connect: () => socket })
  const value = { userId: "alice", pool }

  pools.push(pool)

  function Wrapper({ children }: { children: ReactNode }) {
    return <BotConnectionsContext value={value}>{children}</BotConnectionsContext>
  }

  const hook = renderHook(() => useBotThread(1, 1, { markSeen }), { wrapper: Wrapper })

  act(() => socket.open())

  return { socket, ...hook }
}

function text(seq: number, delta: string) {
  return { seq, threadId: 1, turnId: 1, at: seq, event: { type: "text", delta } }
}

const window = { fromTurn: 1, hasEarlier: false }

test("a background subscription does not mark a completed reply seen", async () => {
  const before = document.visibilityState

  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true })

  try {
    const background = harness(false)
    const visible = harness()

    await act(async () => {
      for (const { socket } of [background, visible]) {
        socket.reply("subscribe", {
          events: [
            text(1, "Reply"),
            { seq: 2, threadId: 1, turnId: 1, at: 2, event: { type: "done" } },
          ],
          cursor: 2,
          window,
        })
        socket.reply("listQueue", { items: [], paused: false })
        socket.reply("limitState", null)
      }
    })
    expect(background.result.current.messages[0]?.text).toBe("Reply")
    expect(background.socket.calls.some((call) => call.method === "markSeen")).toBe(false)
    expect(visible.socket.calls.some((call) => call.method === "markSeen")).toBe(true)
  } finally {
    Object.defineProperty(document, "visibilityState", { value: before, configurable: true })
  }
})

test("replay, queue, and limit start together; live events drain before auxiliary reads", async () => {
  const { socket, result } = harness()

  expect(socket.calls.map((call) => call.method)).toEqual(["subscribe", "listQueue", "limitState"])
  act(() => socket.emit("message", { type: "events", threadId: 1, events: [text(2, "live")] }))
  await act(async () => {
    socket.reply("subscribe", { events: [text(1, "replay ")], cursor: 1, window })
  })
  expect(result.current.messages[0]?.text).toBe("replay live")
  act(() => socket.emit("message", { type: "queue", threadId: 1, items: [], paused: true }))
  await act(async () => {
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.queue.paused).toBe(true)
  expect(result.current.error).toBeNull()
})

test("auxiliary failure leaves live replay intact and reports a retryable status error", async () => {
  const { socket, result } = harness()

  act(() => socket.emit("message", { type: "events", threadId: 1, events: [text(2, "B")] }))
  await act(async () => {
    socket.reply("subscribe", { events: [text(1, "A")], cursor: 1, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.calls.find((call) => call.method === "limitState")!.reject(new Error("unavailable"))
  })
  expect(result.current.messages[0]?.text).toBe("AB")
  expect(result.current.error).toBe(
    "Chat loaded, but some details could not load. Retry to refresh them.",
  )
  act(() => socket.emit("message", { type: "events", threadId: 1, events: [text(3, "C")] }))
  expect(result.current.messages[0]?.text).toBe("ABC")
})

test("an older reconnect cannot change the new replay or consume its buffer", async () => {
  const { socket, result } = harness()
  const stale = socket.calls.shift()!

  act(() => {
    socket.close()
    socket.open()
  })
  act(() => socket.emit("message", { type: "events", threadId: 1, events: [text(2, "new")] }))
  await act(async () => {
    stale.resolve({ events: [text(1, "stale")], cursor: 1, window })
  })
  expect(result.current.messages).toHaveLength(0)
  await act(async () => {
    socket.reply("subscribe", { events: [text(1, "current ")], cursor: 1, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.messages[0]?.text).toBe("current new")
})

test("a failed replay keeps the chat live, and the next replay reloads the window", async () => {
  const { socket, result } = harness()

  act(() => socket.emit("message", { type: "events", threadId: 1, events: [text(5, "live")] }))
  await act(async () => {
    socket.calls.shift()!.reject(new Error("unavailable"))
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.error).toBe("unavailable")
  expect(result.current.messages[0]?.text).toBe("live")
  act(() => socket.emit("message", { type: "events", threadId: 1, events: [text(6, " more")] }))
  expect(result.current.messages[0]?.text).toBe("live more")

  act(() => void result.current.retry())
  const retried = socket.calls.find((call) => call.method === "subscribe")!

  expect(retried.args).toEqual([{ threadId: 1, fromSeq: 0 }])
  await act(async () => {
    socket.reply("subscribe", {
      events: [text(1, "a"), text(5, "live"), text(6, " more")],
      cursor: 6,
      window,
    })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.messages[0]?.text).toBe("alive more")
  expect(result.current.error).toBeNull()
})
