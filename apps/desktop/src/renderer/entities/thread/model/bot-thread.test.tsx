import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"
import { TRAIL_PAGE_SIZE } from "@vex/core/chat/messages"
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

function harness(markSeen = true) {
  const sockets: TestBotSocket[] = []
  const pool = createBotSocketPool("alice", {
    connect: () => {
      const socket = new TestBotSocket()

      sockets.push(socket)

      return socket
    },
  })
  const value = { userId: "alice", pool }

  pools.push(pool)

  function Wrapper({ children }: { children: ReactNode }) {
    return <BotConnectionsContext value={value}>{children}</BotConnectionsContext>
  }

  const hook = renderHook(() => useBotThread(1, 1, { markSeen }), {
    wrapper: Wrapper,
  })

  const socket = sockets[0]!

  act(() => socket.open())

  return { socket, sockets, ...hook }
}

function text(seq: number, delta: string) {
  return { seq, threadId: 1, turnId: 1, at: seq, event: { type: "text", delta } }
}

const window = { fromTurn: 1, hasEarlier: false }
/** A window the server says has older turns before it, which only the outline lists. */
const earlierWindow = { fromTurn: 1, hasEarlier: true }

test("Stop identifies the live turn or the particular approval card's turn", async () => {
  const { result, socket } = harness(false)

  await act(async () => {
    socket.reply("subscribe", {
      events: [{ ...text(1, "Working"), turnId: 9 }],
      cursor: 1,
      window,
    })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.busy).toBe(true)

  await act(async () => {
    const stopped = result.current.stop()

    expect(socket.calls.find((call) => call.method === "stopDisplayedTurn")?.args).toEqual([
      { threadId: 1, turnId: 9 },
    ])
    socket.reply("stopDisplayedTurn", true)
    await stopped
  })
  expect(result.current.busy).toBe(true)

  await act(async () => {
    const stopped = result.current.stop(7)

    expect(socket.calls.find((call) => call.method === "stopDisplayedTurn")?.args).toEqual([
      { threadId: 1, turnId: 7 },
    ])
    socket.reply("stopDisplayedTurn", false)
    await stopped
  })
  expect(socket.calls.some((call) => call.method === "stop")).toBe(false)
  expect(result.current.error).toContain("did not stop another turn")
  expect(result.current.busy).toBe(true)

  for (const [failure, expected] of [
    ["Method stopDisplayedTurn does not exist", "The server must be updated"],
    ["Connection dropped after sending", "could not confirm the stop request"],
  ] as const) {
    await act(async () => {
      const stopped = result.current.stop()
      const index = socket.calls.findIndex((call) => call.method === "stopDisplayedTurn")
      const [call] = socket.calls.splice(index, 1)

      if (index < 0 || !call) throw new Error("Expected a scoped Stop call")

      call.reject(new Error(failure))
      await stopped
    })
    expect(socket.calls.some((call) => call.method === "stop")).toBe(false)
    expect(result.current.error).toContain(expected)
    expect(result.current.busy).toBe(true)
  }
})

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

test("returning to a finished chat marks it seen without another message", async () => {
  const before = document.visibilityState

  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true })

  try {
    const { socket, unmount } = harness()

    await act(async () => {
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
    })
    expect(socket.calls.some((call) => call.method === "markSeen")).toBe(false)

    act(() => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true })
      document.dispatchEvent(new globalThis.window.Event("visibilitychange"))
    })
    expect(socket.calls.find((call) => call.method === "markSeen")?.args).toEqual([
      { threadId: 1, seq: 2 },
    ])
    socket.reply("markSeen", null)
    unmount()
    act(() => {
      document.dispatchEvent(new globalThis.window.Event("visibilitychange"))
    })
    expect(socket.calls.some((call) => call.method === "markSeen")).toBe(false)
  } finally {
    Object.defineProperty(document, "visibilityState", { value: before, configurable: true })
  }
})

test("visibility changes do not mark replaying, running, or background chats seen", async () => {
  const before = document.visibilityState

  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true })

  try {
    const replaying = harness()
    const running = harness()
    const background = harness(false)

    await act(async () => {
      running.socket.reply("subscribe", { events: [text(1, "Working")], cursor: 1, window })
      background.socket.reply("subscribe", {
        events: [{ seq: 2, threadId: 1, turnId: 1, at: 2, event: { type: "done" } }],
        cursor: 2,
        window,
      })
    })
    act(() => {
      document.dispatchEvent(new globalThis.window.Event("visibilitychange"))
    })

    for (const { socket } of [replaying, running, background]) {
      expect(socket.calls.some((call) => call.method === "markSeen")).toBe(false)
    }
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

test("a live chat becomes ready while its outline is still loading", async () => {
  const { socket, result } = harness()

  // The rail opened before the chat had loaded: the outline waits for the replay, not the reverse.
  act(() => result.current.loadOutline())
  expect(result.current.loading).toBe(true)
  await act(async () => {
    socket.reply("subscribe", { events: [text(1, "Live")], cursor: 1, window: earlierWindow })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.messages[0]?.text).toBe("Live")
  expect(result.current.loading).toBe(false)
  expect(socket.calls.some((call) => call.method === "messageTrail")).toBe(true)

  await act(async () => {
    socket.calls.find((call) => call.method === "messageTrail")!.reject(new Error("unavailable"))
  })
  expect(result.current.loading).toBe(false)
  expect(result.current.messages[0]?.text).toBe("Live")
  expect(result.current.error).toBe(
    "Chat loaded, but some details could not load. Retry to refresh them.",
  )
})

test("a streaming delta changes messages but keeps the settled prompts' identity", async () => {
  const { socket, result } = harness()
  const prompt = { seq: 1, threadId: 1, turnId: 1, at: 1, event: { type: "user_msg", text: "hi" } }

  await act(async () => {
    socket.reply("subscribe", { events: [prompt, text(2, "Hel")], cursor: 2, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })

  const { messages, settled } = result.current

  act(() => socket.emit("message", { type: "events", threadId: 1, events: [text(3, "lo")] }))
  expect(result.current.streaming?.text).toBe("Hello")
  expect(result.current.messages).not.toBe(messages)
  expect(result.current.settled).toBe(settled)
  expect(settled.map((message) => message.role)).toEqual(["user"])
})

test("queue and limit apply while the outline is still loading", async () => {
  const { socket, result } = harness()
  const limit = { engine: "codex", resetsAt: 1_000, estimated: false, autoResume: true }

  act(() => result.current.loadOutline())
  await act(async () => {
    socket.reply("subscribe", { events: [text(1, "Live")], cursor: 1, window: earlierWindow })
    socket.reply("listQueue", { items: [], paused: true })
    socket.reply("limitState", limit)
  })
  expect(socket.calls.some((call) => call.method === "messageTrail")).toBe(true)
  expect(result.current.queue.paused).toBe(true)
  expect(result.current.limit).toEqual(limit)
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
  expect(result.current.error).toBe("Could not load this chat.")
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

test("compacted replay resumes at its covered cursor and ignores covered buffered events", async () => {
  const { socket, result } = harness()

  act(() =>
    socket.emit("message", {
      type: "events",
      threadId: 1,
      events: [text(8, "covered"), text(11, " live")],
    }),
  )
  await act(async () => {
    socket.reply("subscribe", { events: [text(2, "Compacted")], cursor: 10, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.messages[0]?.text).toBe("Compacted live")
  act(() => {
    socket.close()
    socket.open()
  })
  expect(socket.calls.find((call) => call.method === "subscribe")?.args).toEqual([
    { threadId: 1, fromSeq: 11 },
  ])
  await act(async () => {
    socket.reply("subscribe", { events: [], cursor: 20 })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  act(() => {
    socket.close()
    socket.open()
  })
  expect(socket.calls.find((call) => call.method === "subscribe")?.args).toEqual([
    { threadId: 1, fromSeq: 20 },
  ])
})

test("overlapping replay and live batches append each already-covered delta only once", async () => {
  const { socket, result } = harness()

  act(() =>
    socket.emit("message", { type: "events", threadId: 1, events: [text(3, "C"), text(2, "B")] }),
  )
  await act(async () => {
    socket.reply("subscribe", { events: [text(1, "A"), text(2, "B")], cursor: 2, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.messages[0]?.text).toBe("ABC")
  act(() =>
    socket.emit("message", {
      type: "events",
      threadId: 1,
      events: [text(2, "B"), text(3, "C"), text(4, "D")],
    }),
  )
  expect(result.current.messages[0]?.text).toBe("ABCD")
})

test("a dropped socket keeps the reply on screen and retries the connection", async () => {
  const { socket, sockets, result } = harness()

  await act(async () => {
    socket.reply("subscribe", {
      events: [text(1, "Here is half a reply"), text(2, " and the rest of it")],
      cursor: 2,
      window,
    })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })

  expect(result.current.connection).toBe("open")

  act(() => socket.close())

  expect(result.current.connection).toBe("lost")
  expect(result.current.messages[0]?.text).toBe("Here is half a reply and the rest of it")
  expect(result.current.busy).toBe(true)

  act(() => result.current.reconnect())

  const replacement = sockets[1]!

  expect(socket.closes).toBe(2)
  expect(replacement.calls).toHaveLength(0)

  act(() => socket.open())
  expect(result.current.connection).toBe("lost")

  act(() => replacement.open())

  expect(replacement.calls.find((call) => call.method === "subscribe")?.args).toEqual([
    { threadId: 1, fromSeq: 2 },
  ])

  expect(result.current.connection).toBe("open")
})

test("a session the server ends is reported as ended, not as a connection waiting to return", async () => {
  const { socket, result } = harness()

  await act(async () => {
    socket.reply("subscribe", { events: [text(1, "Half a reply")], cursor: 1, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })

  act(() => socket.endSession())

  expect(result.current.connection).toBe("ended")
  expect(result.current.messages[0]?.text).toBe("Half a reply")
})

test("a turned-off account reads as itself, not as a session to sign in for", async () => {
  const { socket, result } = harness()

  act(() => socket.endSession(1008, "Account disabled"))

  expect(result.current.connection).toBe("disabled")
})

test("a chat retried after the server ended its session hears frames again", async () => {
  const sockets: TestBotSocket[] = []
  const pool = createBotSocketPool("alice", {
    connect: () => {
      const socket = new TestBotSocket()

      sockets.push(socket)

      return socket
    },
  })
  const value = { userId: "alice", pool }

  pools.push(pool)

  function Wrapper({ children }: { children: ReactNode }) {
    return <BotConnectionsContext value={value}>{children}</BotConnectionsContext>
  }

  const { result } = renderHook(() => useBotThread(1, 1, { markSeen: false }), {
    wrapper: Wrapper,
  })

  act(() => sockets[0]!.open())

  await act(async () => {
    sockets[0]!.reply("subscribe", { events: [text(1, "Half a reply")], cursor: 1, window })
    sockets[0]!.reply("listQueue", { items: [], paused: false })
    sockets[0]!.reply("limitState", null)
  })

  act(() => sockets[0]!.endSession())
  expect(result.current.connection).toBe("ended")

  // The chat is still mounted; its retry must reach the socket the listener is on.
  const replay = { events: [text(1, "Half a reply"), text(2, " and the rest")], cursor: 2, window }

  await act(async () => {
    void result.current.retry()
    sockets[1]!.open()

    // The reopen replays on its own too, so both subscriptions get the same answer.
    while (sockets[1]!.calls.some((call) => call.method === "subscribe")) {
      sockets[1]!.reply("subscribe", replay)
      sockets[1]!.reply("listQueue", { items: [], paused: false })
      sockets[1]!.reply("limitState", null)
    }
  })

  expect(result.current.connection).toBe("open")
  expect(result.current.messages[0]?.text).toBe("Half a reply and the rest")
})

/** Whole turns as the server pages them: a question, its reply and the turn's end. */
function turns(count: number, from = 1) {
  return Array.from({ length: count }, (_, index) => {
    const turnId = from + index
    const seq = (turnId - 1) * 3 + 1

    return [
      {
        seq,
        threadId: 1,
        turnId,
        at: seq,
        event: { type: "user_msg", text: `Q${turnId}`, clientId: `c${turnId}` },
      },
      {
        seq: seq + 1,
        threadId: 1,
        turnId,
        at: seq + 1,
        event: { type: "text", delta: `A${turnId}` },
      },
      { seq: seq + 2, threadId: 1, turnId, at: seq + 2, event: { type: "done" } },
    ]
  }).flat()
}

const firstSeqOf = (turnId: number) => (turnId - 1) * 3 + 1

test("a trim drops the turns the reader left behind, and paging still reads them back", async () => {
  const { socket, result } = harness()

  await act(async () => {
    socket.reply("subscribe", { events: turns(60), cursor: 180, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  expect(result.current.messages).toHaveLength(120)
  expect(result.current.hasEarlier).toBe(false)

  // A cut that would leave a handful of turns: nothing leaves.
  act(() => result.current.trim(firstSeqOf(55)))
  expect(result.current.messages).toHaveLength(120)

  act(() => result.current.trim(firstSeqOf(20)))
  expect(result.current.messages[0]?.turnId).toBe(20)
  expect(result.current.messages).toHaveLength(82)
  expect(result.current.turnTimes[0]?.turnId).toBe(20)
  expect(result.current.hasEarlier).toBe(true)

  // A late event of a dropped turn cannot reopen it.
  act(() =>
    socket.emit("message", {
      type: "events",
      threadId: 1,
      events: [
        { seq: 181, threadId: 1, turnId: 10, at: 1, event: { type: "text", delta: "late" } },
      ],
    }),
  )
  expect(result.current.messages).toHaveLength(82)
  expect(result.current.messages.some((message) => message.text.includes("late"))).toBe(false)

  // The paging window moved to the cut, so "Load earlier" asks for exactly the dropped turns.
  await act(async () => {
    const earlier = result.current.loadEarlier()
    const page = socket.calls.findLast((call) => call.method === "history")!

    expect(page.args).toEqual([{ threadId: 1, beforeTurn: 20 }])
    page.resolve({ events: turns(10, 10), fromTurn: 10, hasEarlier: true })
    await earlier
  })
  expect(result.current.messages[0]?.turnId).toBe(10)
  expect(result.current.messages).toHaveLength(102)
})

/** The rail's short previews of `count` turns, as `messageTrail` pages them. */
function previews(count: number, from = 1) {
  return Array.from({ length: count }, (_, index) => {
    const turnId = from + index
    const seq = firstSeqOf(turnId)
    const ask = { threadId: 1, turnId, role: "user", text: `Q${turnId}`, status: "done" }
    const reply = { threadId: 1, turnId, role: "assistant", text: `A${turnId}`, status: "done" }

    return [
      { ...ask, firstSeq: seq, lastSeq: seq },
      { ...reply, firstSeq: seq + 1, lastSeq: seq + 2 },
    ]
  }).flat()
}

test("the outline is one list: the rail's previews, an open history page and the live turns", async () => {
  const { socket, result } = harness()

  act(() => result.current.loadOutline())
  await act(async () => {
    socket.reply("subscribe", {
      events: turns(10, 51),
      cursor: firstSeqOf(61) - 1,
      window: { fromTurn: 51, hasEarlier: true },
    })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  await act(async () => socket.reply("messageTrail", previews(50)))

  await act(async () => {
    const jumped = result.current.loadThrough(20)

    socket.reply("history", { events: turns(5, 16), fromTurn: 16, hasEarlier: true })
    expect(await jumped).toBe(true)
  })

  expect(result.current.history).toBe(true)
  expect(result.current.messages.map((message) => message.turnId)).toEqual(
    [16, 17, 18, 19, 20].flatMap((turnId) => [turnId, turnId]),
  )

  const { outline } = result.current

  expect(outline.map((message) => message.turnId)).toEqual(
    Array.from({ length: 60 }, (_, index) => [index + 1, index + 1]).flat(),
  )
  // The page's own messages stand in for their previews, and the live turns stay listed.
  expect(outline.find((message) => message.firstSeq === firstSeqOf(20))).toBe(
    result.current.messages.find((message) => message.firstSeq === firstSeqOf(20)),
  )
  expect(outline.at(-1)?.text).toBe("A60")
})

/** Replies to the replay that opens the chat on turns 51–60 of 60. */
async function openOnLatest(socket: TestBotSocket) {
  await act(async () => {
    socket.reply("subscribe", {
      events: turns(10, 51),
      cursor: firstSeqOf(61) - 1,
      window: { fromTurn: 51, hasEarlier: true },
    })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
}

const trailCalls = (socket: TestBotSocket) =>
  socket.calls.filter((call) => call.method === "messageTrail")

test("the outline is read only once the rail asks, and only for a chat its window cannot hold", async () => {
  const whole = harness()

  await act(async () => {
    whole.socket.reply("subscribe", { events: turns(3), cursor: 9, window })
    whole.socket.reply("listQueue", { items: [], paused: false })
    whole.socket.reply("limitState", null)
  })
  act(() => whole.result.current.loadOutline())
  // Every turn is already held, so the outline lists them without a read.
  expect(trailCalls(whole.socket)).toHaveLength(0)
  expect(whole.result.current.outline).toHaveLength(6)

  const long = harness()

  await openOnLatest(long.socket)
  expect(trailCalls(long.socket)).toHaveLength(0)
  expect(long.result.current.outline).toHaveLength(20)

  act(() => long.result.current.loadOutline())
  act(() => long.result.current.loadOutline())
  expect(trailCalls(long.socket).map((call) => call.args)).toEqual([[{ threadId: 1, afterSeq: 0 }]])
  await act(async () => long.socket.reply("messageTrail", previews(50)))
  expect(long.result.current.outline).toHaveLength(120)
})

test("a reconnect keeps the outline and reads none of it again", async () => {
  const { socket, result } = harness()

  await openOnLatest(socket)
  act(() => result.current.loadOutline())
  await act(async () => socket.reply("messageTrail", previews(50)))

  act(() => {
    socket.close()
    socket.open()
  })
  await act(async () => {
    socket.reply("subscribe", { events: turns(1, 61), cursor: firstSeqOf(62) - 1 })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })

  expect(trailCalls(socket)).toHaveLength(0)
  act(() => result.current.loadOutline())
  expect(trailCalls(socket)).toHaveLength(0)
  // The turn that arrived over the new connection joins the outline from the live view.
  expect(result.current.outline.map((message) => message.turnId).at(-1)).toBe(61)
  expect(result.current.outline).toHaveLength(122)
})

test("an outline cut off by a dropped socket continues after its last page", async () => {
  const { socket, result } = harness()
  const fullPage = Array.from({ length: TRAIL_PAGE_SIZE / 2 }, (_, index) => index + 1).flatMap(
    (turnId) => previews(1, turnId),
  )

  await openOnLatest(socket)
  act(() => result.current.loadOutline())
  await act(async () => socket.reply("messageTrail", fullPage))
  expect(trailCalls(socket).map((call) => call.args)).toEqual([
    [{ threadId: 1, afterSeq: fullPage.at(-1)!.firstSeq }],
  ])

  act(() => {
    socket.close()
    socket.open()
  })
  await openOnLatest(socket)
  expect(trailCalls(socket).map((call) => call.args)).toEqual([
    [{ threadId: 1, afterSeq: fullPage.at(-1)!.firstSeq }],
  ])
  await act(async () => socket.reply("messageTrail", []))
  expect(trailCalls(socket)).toHaveLength(0)
  expect(result.current.outline).toHaveLength(fullPage.length)
  expect(result.current.error).toBeNull()
})

test("a trim keeps a read outline whole without reading it again", async () => {
  const { socket, result } = harness()

  await act(async () => {
    socket.reply("subscribe", { events: turns(60), cursor: 180, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  act(() => result.current.loadOutline())
  act(() => result.current.trim(firstSeqOf(20)))
  // The window held every turn until the trim, so the outline's first read starts now.
  expect(trailCalls(socket).map((call) => call.args)).toEqual([[{ threadId: 1, afterSeq: 0 }]])
  await act(async () => socket.reply("messageTrail", previews(60)))

  act(() => result.current.trim(firstSeqOf(40)))
  expect(result.current.messages[0]?.turnId).toBe(40)
  expect(trailCalls(socket)).toHaveLength(0)
  expect(result.current.outline).toHaveLength(120)
})

/** Opens on all 60 turns, then trims the 39 before turn 40, as the scroll layer asks once settled. */
async function trimmedChat() {
  const chat = harness()

  await act(async () => {
    chat.socket.reply("subscribe", { events: turns(60), cursor: 180, window })
    chat.socket.reply("listQueue", { items: [], paused: false })
    chat.socket.reply("limitState", null)
  })
  act(() => chat.result.current.trim(firstSeqOf(40)))
  expect(chat.result.current.messages[0]?.turnId).toBe(40)

  return chat
}

const historyCalls = (socket: TestBotSocket) =>
  socket.calls.filter((call) => call.method === "history")

test("a `?at=` seq the trim dropped finds its turn without reading the outline", async () => {
  const { socket, result } = await trimmedChat()

  // A user message and a reply of dropped turns; the live view's own seqs; seqs before the chat.
  expect(result.current.turnOf(firstSeqOf(25))).toBe(25)
  expect(result.current.turnOf(firstSeqOf(39) + 1)).toBe(39)
  expect(result.current.turnOf(firstSeqOf(50))).toBe(50)
  expect(result.current.turnOf(0)).toBeNull()
  expect(trailCalls(socket)).toHaveLength(0)
})

test("a jump to a dropped turn pages the live view back to it instead of opening history", async () => {
  const { socket, result } = await trimmedChat()
  let jumped: Promise<boolean> | undefined

  act(() => {
    jumped = result.current.loadThrough(25)
  })
  // Two pages back from the cut, each continuing where the last began.
  expect(historyCalls(socket).map((call) => call.args)).toEqual([[{ threadId: 1, beforeTurn: 40 }]])
  await act(async () => {
    socket.reply("history", { events: turns(8, 32), fromTurn: 32, hasEarlier: true })
  })
  expect(historyCalls(socket).map((call) => call.args)).toEqual([[{ threadId: 1, beforeTurn: 32 }]])
  await act(async () => {
    socket.reply("history", { events: turns(8, 24), fromTurn: 24, hasEarlier: true })
    expect(await jumped).toBe(true)
  })

  expect(result.current.history).toBe(false)
  expect(result.current.messages[0]?.turnId).toBe(24)
  expect(result.current.messages.at(-1)?.turnId).toBe(60)
  expect(result.current.hasEarlier).toBe(true)
  expect(result.current.loading).toBe(false)
  // The restored turns are live again, so the index no longer answers for them.
  expect(result.current.turnOf(firstSeqOf(25))).toBe(25)
})

test("a reply streams on while the reader holds a restored turn", async () => {
  const { socket, result } = await trimmedChat()

  await act(async () => {
    const jumped = result.current.loadThrough(30)

    socket.reply("history", { events: turns(10, 30), fromTurn: 30, hasEarlier: true })
    expect(await jumped).toBe(true)
  })

  const held = result.current.messages.find((message) => message.turnId === 30)
  const live = { threadId: 1, turnId: 61, at: 1 }

  act(() =>
    socket.emit("message", {
      type: "events",
      threadId: 1,
      events: [
        { ...live, seq: 181, event: { type: "user_msg", text: "Q61", clientId: "c61" } },
        { ...live, seq: 182, event: { type: "text", delta: "streaming" } },
      ],
    }),
  )
  act(() =>
    socket.emit("message", {
      type: "events",
      threadId: 1,
      events: [{ ...live, seq: 183, event: { type: "text", delta: " on" } }],
    }),
  )

  expect(result.current.streaming?.text).toBe("streaming on")
  // The turn being read keeps its identity, so its row is not rebuilt under the reader.
  expect(result.current.messages.find((message) => message.turnId === 30)).toBe(held)
  expect(result.current.messages[0]?.turnId).toBe(30)
})

test("a jump far past what a trim dropped opens that turn as history", async () => {
  const { socket, result } = harness()

  await act(async () => {
    socket.reply("subscribe", { events: turns(150), cursor: 450, window })
    socket.reply("listQueue", { items: [], paused: false })
    socket.reply("limitState", null)
  })
  act(() => result.current.trim(firstSeqOf(140)))
  expect(result.current.messages[0]?.turnId).toBe(140)

  await act(async () => {
    const jumped = result.current.loadThrough(5)

    expect(historyCalls(socket).map((call) => call.args)).toEqual([
      [{ threadId: 1, beforeTurn: 6 }],
    ])
    socket.reply("history", { events: turns(5), fromTurn: 1, hasEarlier: false })
    expect(await jumped).toBe(true)
  })
  expect(result.current.history).toBe(true)
})
