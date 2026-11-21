import { expect, test } from "bun:test"

import { QueryClient, QueryObserver } from "@tanstack/react-query"
import type { ServerMessage } from "@vex/core/protocol/bot-socket"

import { TestBotSocket } from "@/tests/bot-socket"

import { botLiveKeys, reconcileBotMessage, refreshBotSnapshots } from "./bot-realtime"
import { type BotClose, createBotSocketPool, SessionChangedError } from "./bot-socket-pool"

test("chat, list, and screen share one transport; it closes only after the last lease", () => {
  const sockets: TestBotSocket[] = []

  const pool = createBotSocketPool("alice", {
    idleMs: 0,
    connect: () => {
      const socket = new TestBotSocket()

      sockets.push(socket)

      return socket
    },
  })

  const first = pool.subscribe(1, {})
  const second = pool.subscribe(1, {})
  const third = pool.subscribe(1, {})

  expect(sockets).toHaveLength(1)
  first()
  second()
  expect(sockets[0]!.closes).toBe(0)
  third()
  expect(sockets[0]!.closes).toBe(1)
})

test("command-only consumers connect on demand and share the socket during the idle grace", async () => {
  const socket = new TestBotSocket()
  let opened = 0

  const pool = createBotSocketPool("alice", {
    idleMs: 20,
    connect: () => {
      opened += 1

      return socket
    },
  })

  expect(opened).toBe(0)
  const first = pool.call<number>(2, "runRoutineNow")

  expect(opened).toBe(1)
  socket.reply("runRoutineNow", 42)
  expect(await first).toBe(42)
  expect(socket.closes).toBe(0)

  const second = pool.call<number>(2, "setRoutinePaused")

  socket.reply("setRoutinePaused", 1)
  await second
  expect(opened).toBe(1)
  await Bun.sleep(40)
  expect(socket.closes).toBe(1)
})

test("close cancels idle timers and refuses later use", async () => {
  const socket = new TestBotSocket()
  const pool = createBotSocketPool("alice", { idleMs: 20, connect: () => socket })
  const release = pool.subscribe(1, {})

  release()
  pool.close()
  expect(socket.closes).toBe(1)
  await Bun.sleep(40)
  expect(socket.closes).toBe(1)
  expect(pool.call(1, "listThreads")).rejects.toBeInstanceOf(SessionChangedError)
  pool.subscribe(1, {})()
  expect(socket.closes).toBe(1)
})

test("open reports whether it is the connection's first", () => {
  const socket = new TestBotSocket()
  const opens: boolean[] = []

  const pool = createBotSocketPool("alice", {
    connect: () => socket,
    onOpen: (_botId, first) => opens.push(first),
  })

  const release = pool.subscribe(1, {})

  socket.open()
  socket.close()
  socket.open()
  expect(opens).toEqual([true, false])
  release()
  pool.close()
})

test("a session that ends keeps its entry for the readers on it and revives on a fresh socket", async () => {
  const sockets: TestBotSocket[] = []
  const pool = createBotSocketPool("alice", {
    idleMs: 0,
    connect: () => {
      const socket = new TestBotSocket()

      sockets.push(socket)

      return socket
    },
  })
  const closes: BotClose[] = []
  const frames: ServerMessage[] = []
  const release = pool.subscribe(1, {
    onClose: (close) => closes.push(close),
    onMessage: (message) => frames.push(message),
  })

  sockets[0]!.open()
  sockets[0]!.endSession()
  expect(closes).toEqual(["ended"])

  // The chat is still mounted and calls again: the same listener hears the new socket.
  const call = pool.call<unknown[]>(1, "listThreads")

  expect(sockets).toHaveLength(2)
  sockets[1]!.open()
  sockets[1]!.emit("message", { type: "threads", threads: [] })
  sockets[1]!.reply("listThreads", [])
  expect(await call).toEqual([])
  expect(frames).toEqual([{ type: "threads", threads: [] }])

  release()
  pool.close()
})

test("a disabled account is its own close, not a session that ended", () => {
  const socket = new TestBotSocket()
  const pool = createBotSocketPool("alice", { connect: () => socket })
  const closes: BotClose[] = []
  const release = pool.subscribe(1, { onClose: (close) => closes.push(close) })

  socket.open()
  socket.endSession(1008, "Account disabled")
  expect(closes).toEqual(["disabled"])

  release()
  pool.close()
})

test("a drop the SDK can reconnect keeps the same socket and says so", () => {
  const sockets: TestBotSocket[] = []
  const pool = createBotSocketPool("alice", {
    connect: () => {
      const socket = new TestBotSocket()

      sockets.push(socket)

      return socket
    },
  })
  const closes: BotClose[] = []
  const release = pool.subscribe(1, { onClose: (close) => closes.push(close) })

  sockets[0]!.open()
  sockets[0]!.close()
  expect(closes).toEqual(["lost"])

  const again = pool.subscribe(1, {})

  expect(sockets).toHaveLength(1)
  again()
  release()
  pool.close()
})

test("first open refetches only snapshots cached before the socket; reconnects refetch all", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const reads = { cached: 0, loading: 0 }
  const pending = Promise.withResolvers<number>()

  await client.prefetchQuery({ queryKey: botLiveKeys.threads("alice", 1), queryFn: () => 0 })

  const observers = [
    new QueryObserver(client, {
      queryKey: botLiveKeys.threads("alice", 1),
      queryFn: () => ++reads.cached,
      staleTime: Infinity,
    }),
    new QueryObserver(client, {
      queryKey: botLiveKeys.screen("alice", 1, 2),
      queryFn: () => {
        reads.loading += 1

        return reads.loading === 1 ? pending.promise : reads.loading
      },
      staleTime: Infinity,
    }),
  ].map((observer) => observer.subscribe(() => undefined))

  expect(reads).toEqual({ cached: 0, loading: 1 })
  refreshBotSnapshots(client, "alice", 1, true)
  pending.resolve(1)
  await Bun.sleep(0)
  expect(reads).toEqual({ cached: 1, loading: 1 })
  refreshBotSnapshots(client, "alice", 1, false)
  await Bun.sleep(0)
  expect(reads).toEqual({ cached: 2, loading: 2 })

  for (const unsubscribe of observers) unsubscribe()

  client.clear()
})

test("late consumers receive an open notification and malformed frames never reach subscribers", () => {
  const socket = new TestBotSocket()
  const pool = createBotSocketPool("alice", { connect: () => socket })
  let opens = 0
  let messages = 0
  const release = pool.subscribe(1, {})

  socket.open()

  const late = pool.subscribe(1, {
    onOpen: () => {
      opens += 1
    },
    onMessage: () => {
      messages += 1
    },
  })

  socket.emit("message", { type: "threads", threads: "bad" })
  socket.emit("message", { type: "rpc", result: [] })
  socket.emit("message", { type: "threads", threads: [] })
  expect(opens).toBe(1)
  expect(messages).toBe(1)
  release()
  late()
  pool.close()
})

test("account teardown closes pending operations and cannot publish later frames", async () => {
  const socket = new TestBotSocket()
  const pool = createBotSocketPool("alice", { connect: () => socket })
  let messages = 0

  pool.subscribe(1, {
    onMessage: () => {
      messages += 1
    },
  })
  const result = pool.call(1, "listThreads").catch(() => "closed")

  pool.close()
  socket.emit("message", { type: "threads", threads: [] })
  expect(await result).toBe("closed")
  expect(messages).toBe(0)
})

test("late thread-list snapshots cannot replace broadcasts or another account's cache", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const key = botLiveKeys.threads("alice", 1)
  const other = botLiveKeys.threads("bob", 1)
  const pending = Promise.withResolvers<string[]>()
  const read = client.query({ queryKey: key, queryFn: () => pending.promise }).catch(() => null)

  client.setQueryData(other, ["bob"])
  reconcileBotMessage(client, "alice", 1, { type: "threads", threads: [] })
  pending.resolve(["old"])
  await read
  expect(client.getQueryData(key)).toEqual([])
  expect(client.getQueryData(other)).toEqual(["bob"])
  client.clear()
})

test("screen closure beats an older snapshot, and unobserved frames are not cached", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const key = botLiveKeys.screen("alice", 1, 2)
  const pending = Promise.withResolvers<unknown>()
  const read = client.query({ queryKey: key, queryFn: () => pending.promise }).catch(() => null)

  const closed = {
    type: "screen",
    threadId: 2,
    frame: null,
    url: "https://example.com",
    at: 1,
  } as const

  reconcileBotMessage(client, "alice", 1, closed)
  reconcileBotMessage(client, "alice", 1, { ...closed, threadId: 3 })
  pending.resolve({ frame: "old" })
  await read
  expect(client.getQueryData(key)).toBeNull()
  expect(client.getQueryData(botLiveKeys.screen("alice", 1, 3))).toBeUndefined()
  client.clear()
})

/** An event record as it arrives over the socket, of any `type` (known or not). */
const wireRecord = (seq: number, type: string) => ({
  seq,
  threadId: 1,
  turnId: 1,
  at: 1,
  event: type === "text" ? { type, delta: "Hi" } : { type },
})

test("an events frame with one record of an unknown type still delivers the others", () => {
  const socket = new TestBotSocket()
  const pool = createBotSocketPool("alice", { connect: () => socket })
  const seqs: number[] = []
  const warn = console.warn

  console.warn = () => undefined

  try {
    const release = pool.subscribe(1, {
      onMessage: (message) => {
        if (message.type === "events") seqs.push(...message.events.map((record) => record.seq))
      },
    })

    socket.open()
    socket.emit("message", {
      type: "events",
      threadId: 1,
      events: [wireRecord(1, "text"), wireRecord(2, "from_a_newer_server"), wireRecord(3, "text")],
    })
    expect(seqs).toEqual([1, 3])
    release()
    pool.close()
  } finally {
    console.warn = warn
  }
})
