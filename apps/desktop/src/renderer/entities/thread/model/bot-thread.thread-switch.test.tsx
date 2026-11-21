import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"

import { BotConnectionsContext } from "@/shared/api/bot-connection"
import { createBotSocketPool, type BotSocketPool } from "@/shared/api/bot-socket-pool"
import { TestBotSocket } from "@/tests/bot-socket"

import { useBotThread } from "./bot-thread"

const pools: BotSocketPool[] = []

afterEach(() => {
  cleanup()

  for (const pool of pools.splice(0)) pool.close()
})

function harness() {
  const socket = new TestBotSocket()
  const pool = createBotSocketPool("alice", { connect: () => socket })
  const value = { userId: "alice", pool }

  pools.push(pool)

  function Wrapper({ children }: { children: ReactNode }) {
    return <BotConnectionsContext value={value}>{children}</BotConnectionsContext>
  }

  const hook = renderHook(({ threadId }: { threadId: number }) => useBotThread(1, threadId), {
    initialProps: { threadId: 1 },
    wrapper: Wrapper,
  })

  act(() => socket.open())

  return { socket, ...hook }
}

const replayWindow = { fromTurn: 1, hasEarlier: false }

function text(threadId: number, seq: number, delta: string) {
  return { seq, threadId, turnId: 1, at: seq, event: { type: "text", delta } }
}

function markSeenCalls(socket: TestBotSocket) {
  return socket.calls.filter((call) => call.method === "markSeen").map((call) => call.args[0])
}

test("switching threads clears state, replays from seq 0, and marks seen with the new seq", async () => {
  const before = document.visibilityState

  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true })

  try {
    const { socket, result, rerender } = harness()

    await act(async () => {
      socket.reply("subscribe", {
        events: [text(1, 10, "OLD")],
        cursor: 10,
        window: replayWindow,
      })
      socket.reply("listQueue", { items: [], paused: false })
      socket.reply("limitState", null)
    })
    expect(result.current.messages[0]?.text).toBe("OLD")

    act(() => rerender({ threadId: 2 }))
    expect(result.current.messages).toHaveLength(0)
    const replay = socket.calls.find((call) => call.method === "subscribe")

    expect(replay?.args).toEqual([{ threadId: 2, fromSeq: 0 }])

    await act(async () => {
      socket.reply("subscribe", {
        events: [
          text(2, 1, "NEW"),
          { seq: 2, threadId: 2, turnId: 1, at: 2, event: { type: "done" } },
        ],
        cursor: 2,
        window: replayWindow,
      })
      socket.reply("listQueue", { items: [], paused: false })
      socket.reply("limitState", null)
    })
    expect(result.current.messages[0]?.text).toBe("NEW")
    expect(markSeenCalls(socket)).toEqual([{ threadId: 2, seq: 2 }])
  } finally {
    Object.defineProperty(document, "visibilityState", { value: before, configurable: true })
  }
})

test("a stale replay from the previous thread cannot populate the new thread", async () => {
  const { socket, result, rerender } = harness()

  // The first thread's replay is still in flight when the thread changes.
  act(() => rerender({ threadId: 2 }))
  await act(async () => {
    // First reply is the stale (thread 1) replay; second is the new (thread 2) one.
    socket.reply("subscribe", {
      events: [text(1, 10, "STALE")],
      cursor: 10,
      window: replayWindow,
    })
    socket.reply("subscribe", {
      events: [text(2, 1, "FRESH")],
      cursor: 1,
      window: replayWindow,
    })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
    socket.reply("limitState", null)
  })
  expect(result.current.messages.map((message) => message.text)).toEqual(["FRESH"])
})

test("an old outline failure cannot change the new thread's readiness or error", async () => {
  const { socket, result, rerender } = harness()

  act(() => result.current.loadOutline())
  await act(async () => {
    socket.reply("subscribe", {
      events: [text(1, 10, "OLD")],
      cursor: 10,
      window: { fromTurn: 2, hasEarlier: true },
    })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.loading).toBe(false)
  const oldTrail = socket.calls.find((call) => call.method === "messageTrail")!

  act(() => rerender({ threadId: 2 }))
  expect(result.current.loading).toBe(true)
  await act(async () => oldTrail.reject(new Error("Old outline failed")))
  expect(result.current.loading).toBe(true)
  expect(result.current.error).toBeNull()
  await act(async () => {
    socket.reply("subscribe", {
      events: [text(2, 1, "NEW")],
      cursor: 1,
      window: replayWindow,
    })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.loading).toBe(false)
  expect(result.current.messages[0]?.text).toBe("NEW")
  expect(result.current.error).toBeNull()
})
