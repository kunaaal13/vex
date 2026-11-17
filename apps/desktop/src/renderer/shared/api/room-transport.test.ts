import { expect, test } from "bun:test"

import type { RoomState } from "@vex/core/protocol/rooms"
import { serve } from "bun"
import { z } from "zod"

import { connectRoom } from "./room-transport"

const Request = z.object({
  type: z.literal("rpc"),
  id: z.string(),
  method: z.string(),
  args: z.array(z.json()),
})

test("the room adapter uses SDK state frames and room RPC names and arguments", async () => {
  const opened = Promise.withResolvers<void>()
  const receivedState = Promise.withResolvers<RoomState>()
  const closed = Promise.withResolvers<void>()
  const requests: z.infer<typeof Request>[] = []
  const paths: string[] = []
  const server = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, host) {
      paths.push(new URL(request.url).pathname)

      if (host.upgrade(request)) return undefined

      return new Response("Expected WebSocket", { status: 400 })
    },
    websocket: {
      open(socket) {
        socket.send(
          JSON.stringify({ type: "cf_agent_identity", name: "alice:7", agent: "room-agent" }),
        )
        socket.send(
          JSON.stringify({ type: "cf_agent_state", state: { messages: [], working: null } }),
        )
      },
      message(socket, data) {
        const request = Request.parse(JSON.parse(String(data)))

        requests.push(request)
        const result = ["messageTrail", "history", "historyAfter"].includes(request.method)
          ? []
          : null

        socket.send(JSON.stringify({ type: "rpc", id: request.id, success: true, result }))
      },
    },
  })
  const room = connectRoom(
    "alice:7",
    {
      onOpen: () => opened.resolve(),
      onClose: () => closed.resolve(),
      onStateUpdate: (state) => receivedState.resolve(state),
    },
    { host: `127.0.0.1:${server.port}`, protocol: "ws" },
  )

  try {
    await opened.promise
    expect(await receivedState.promise).toEqual({ messages: [], pinned: [], working: null })
    expect(await room.trail(5)).toEqual([])
    expect(await room.history(7)).toEqual([])
    expect(await room.historyAfter(9)).toEqual([])
    await room.send({ text: "Hello", clientId: "delivery-1", attachments: [] })
    await room.pin({ id: 2, pinned: true })
    expect(paths).toEqual(["/agents/room-agent/alice:7"])
    expect(requests.map(({ method, args }) => ({ method, args }))).toEqual([
      { method: "messageTrail", args: [{ afterId: 5 }] },
      { method: "history", args: [{ beforeId: 7 }] },
      { method: "historyAfter", args: [{ afterId: 9 }] },
      { method: "send", args: [{ text: "Hello", clientId: "delivery-1", attachments: [] }] },
      { method: "pinMessage", args: [{ id: 2, pinned: true }] },
    ])
    room.close()
    await closed.promise
  } finally {
    room.close()
    await server.stop(true)
  }
})
