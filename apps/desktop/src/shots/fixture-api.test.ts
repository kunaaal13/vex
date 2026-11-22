import { expect, test } from "bun:test"

import { EventRecord } from "@vex/core/chat/events"
import { ThreadSummary } from "@vex/core/chat/schema"
import { z } from "zod"

import { startFixtureApi } from "./fixture-api"
import { CHAT_EVENTS, THREADS } from "./fixtures"

const RpcReply = z.object({
  type: z.literal("rpc"),
  id: z.string(),
  success: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
})

async function connect(origin: string, bot = "owner:1") {
  const socket = new WebSocket(`${origin.replace("http:", "ws:")}/agents/bot-agent/${bot}`)

  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true })
    socket.addEventListener("error", () => reject(new Error("Fixture socket failed")), {
      once: true,
    })
  })

  return socket
}

function rpc(socket: WebSocket, method: string, args: unknown[] = []) {
  const id = crypto.randomUUID()

  return new Promise<z.infer<typeof RpcReply>>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener("message", receive)
      reject(new Error(`Fixture RPC timed out: ${method}`))
    }, 2000)

    function receive(event: MessageEvent) {
      const parsed = RpcReply.safeParse(JSON.parse(String(event.data)))

      if (!parsed.success || parsed.data.id !== id) return

      clearTimeout(timer)
      socket.removeEventListener("message", receive)
      resolve(parsed.data)
    }

    socket.addEventListener("message", receive)
    socket.send(JSON.stringify({ type: "rpc", id, method, args }))
  })
}

test("fixture New chat creates a navigable empty thread and keeps seeded chats", async () => {
  const api = await startFixtureApi()

  try {
    const socket = await connect(api.origin)
    const reply = await rpc(socket, "createThread")

    expect(reply.success).toBe(true)
    const created = ThreadSummary.parse(reply.result)

    expect(created.title).toBeNull()
    expect(THREADS.some((thread) => thread.id === created.id)).toBe(false)
    expect((await rpc(socket, "listThreads")).result).toEqual([created, ...THREADS])
    expect((await rpc(socket, "subscribe", [{ threadId: created.id, fromSeq: 0 }])).result).toEqual(
      {
        events: [],
        cursor: 0,
        window: { fromTurn: 0, hasEarlier: false },
      },
    )
    expect(
      (await rpc(socket, "history", [{ threadId: created.id, beforeTurn: 1 }])).result,
    ).toEqual({
      events: [],
      fromTurn: 0,
      hasEarlier: false,
    })
  } finally {
    await api.stop()
  }
})

test("created chats persist across sockets, broadcast to their bot only, and do not execute models", async () => {
  const api = await startFixtureApi()

  try {
    const socket = await connect(api.origin)
    const peer = await connect(api.origin)
    const other = await connect(api.origin, "owner:2")
    const updates: unknown[] = []
    const otherUpdates: unknown[] = []

    peer.addEventListener("message", (event) => {
      const update = z
        .object({ type: z.literal("threads"), threads: ThreadSummary.array() })
        .safeParse(JSON.parse(String(event.data)))

      if (update.success) updates.push(update.data.threads)
    })
    other.addEventListener("message", (event) => {
      const update = z
        .object({ type: z.literal("threads") })
        .safeParse(JSON.parse(String(event.data)))

      if (update.success) otherUpdates.push(update.data)
    })
    const first = ThreadSummary.parse((await rpc(socket, "createThread")).result)
    const second = ThreadSummary.parse((await rpc(peer, "createThread")).result)

    expect(second.id).toBeGreaterThan(first.id)
    const reopened = await connect(api.origin)

    expect((await rpc(reopened, "listThreads")).result).toEqual([second, first, ...THREADS])
    // Ordered RPC replies act as a barrier for each socket's earlier broadcast frames.
    await rpc(peer, "listThreads")
    expect(updates).toEqual([
      [first, ...THREADS],
      [second, first, ...THREADS],
    ])
    expect((await rpc(other, "listThreads")).result).toEqual(THREADS)
    expect(otherUpdates).toEqual([])
    const sent = await rpc(socket, "send", [{ threadId: first.id, text: "Hello" }])

    expect(sent.success).toBe(false)
    expect(sent.error).toContain("Fixture preview cannot run model messages")
    expect((await rpc(socket, "subscribe", [{ threadId: first.id, fromSeq: 1 }])).result).toEqual({
      events: [],
      cursor: 0,
      window: null,
    })
    expect((await rpc(socket, "subscribe", [{ threadId: 1, fromSeq: 0 }])).result).toEqual({
      events: CHAT_EVENTS,
      cursor: CHAT_EVENTS.length,
      window: { fromTurn: 1, hasEarlier: false },
    })
  } finally {
    await api.stop()
  }
})

test("recorded main and side chats stay unchanged after creation and servers start fresh", async () => {
  const api = await startFixtureApi({
    thread: { events: EventRecord.array().parse(CHAT_EVENTS), fromTurn: 1 },
    sideThread: { events: [], fromTurn: 2 },
  })

  try {
    const socket = await connect(api.origin)
    const initial = ThreadSummary.array().parse((await rpc(socket, "listThreads")).result)
    const main = (await rpc(socket, "subscribe", [{ threadId: 1, fromSeq: 0 }])).result
    const side = (await rpc(socket, "subscribe", [{ threadId: 3, fromSeq: 0 }])).result
    const fresh = ThreadSummary.parse((await rpc(socket, "createThread")).result)

    expect(fresh.id).toBeGreaterThan(3)
    expect((await rpc(socket, "listThreads")).result).toEqual([fresh, ...initial])
    expect((await rpc(socket, "subscribe", [{ threadId: fresh.id, fromSeq: 0 }])).result).toEqual({
      events: [],
      cursor: 0,
      window: { fromTurn: 0, hasEarlier: false },
    })
    expect((await rpc(socket, "subscribe", [{ threadId: 1, fromSeq: 0 }])).result).toEqual(main)
    expect((await rpc(socket, "subscribe", [{ threadId: 3, fromSeq: 0 }])).result).toEqual(side)
    expect((await rpc(socket, "history", [{ threadId: 3, beforeTurn: 2 }])).result).toEqual({
      events: [],
      fromTurn: 1,
      hasEarlier: false,
    })
    const separate = await startFixtureApi()

    try {
      const separateSocket = await connect(separate.origin)

      expect((await rpc(separateSocket, "listThreads")).result).toEqual(THREADS)
    } finally {
      await separate.stop()
    }
  } finally {
    await api.stop()
  }
})
