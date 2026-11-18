import { createHash } from "node:crypto"
import { createServer, type Server } from "node:http"
import type { Socket } from "node:net"

import {
  API_KEYS,
  BOTS,
  BROWSER_SITES,
  CHAT_EVENTS,
  DESK_CARDS,
  INBOX,
  MCP_SERVERS,
  MEMORY_FILES,
  NOTIFICATION_HISTORY,
  NOTIFICATION_SETTINGS,
  PEOPLE,
  PLAN_USAGE,
  PROJECTS,
  PROJECT_CHATS,
  ROOMS,
  ROOM_STATE,
  ROUTINES,
  RUNNERS,
  SESSION,
  SKILLS,
  TEMPLATES,
  THREADS,
  USER_MEMORY,
  WEBHOOKS,
} from "./fixtures"

/** The `Sec-WebSocket-Accept` suffix from RFC 6455. */
const WEB_SOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

/** A fixture API the harness runs for the page: an origin to read from and to keep sockets on. */
export interface FixtureApi {
  origin: string
  /**
   * Holds the answers to `prefix` back by `ms`, so a capture can be taken while the page is still
   * waiting: the only way a still frame shows whether loading text is delayed. Holding the shell's
   * own reads back as well would photograph a blank window instead.
   */
  setLag: (ms: number, prefix?: string) => void
  /** What the page asked for, in order, so a run can show which reads it made. */
  requests: readonly string[]
  /** Stops the server and the sockets the page still holds. */
  stop: () => Promise<void>
}

/** A bot's chat list, its chats' events, and what an open chat renders under its composer. */
const BOT_ANSWERS: Record<string, unknown> = {
  listThreads: THREADS,
  messageTrail: [],
  listQueue: { items: [] },
  limitState: null,
  screen: null,
  pins: [],
  commands: {},
  history: { events: [], fromTurn: 1, hasEarlier: false },
  historyAfter: { events: [], throughTurn: 2, hasLater: false },
  subscribe: {
    events: CHAT_EVENTS,
    cursor: CHAT_EVENTS.length,
    window: { fromTurn: 1, hasEarlier: false },
  },
}

/** The signed-in owner's page reads, by path. */
function answer(pathname: string): unknown {
  if (pathname === "/api/v1/session") return SESSION

  if (pathname === "/api/v1/bots") return BOTS

  if (pathname === "/api/v1/rooms") return ROOMS

  if (pathname === "/api/v1/projects") return PROJECTS

  if (pathname.startsWith("/api/v1/projects/") && pathname.endsWith("/chats")) return PROJECT_CHATS

  if (pathname === "/api/v1/inbox") return INBOX

  if (pathname === "/api/v1/desk") return DESK_CARDS

  if (pathname === "/api/v1/runners") return RUNNERS

  if (pathname === "/api/v1/plan-usage") return PLAN_USAGE

  if (pathname === "/api/v1/skills") return SKILLS

  if (pathname === "/api/v1/people") return PEOPLE

  if (pathname === "/api/v1/api-keys") return API_KEYS

  // Null, not an empty list: the page reads this as "no endpoint saved yet".
  if (pathname === "/api/v1/custom-provider") return null

  if (pathname === "/api/v1/browser-sites") return BROWSER_SITES

  if (pathname === "/api/v1/templates") return TEMPLATES

  if (pathname === "/api/v1/mcp-servers") return MCP_SERVERS

  // What models.dev knows about a model; null is "nothing", not an empty list, and the composer
  // reads it as an object when present.
  if (pathname === "/api/v1/model-facts") return null

  if (pathname === "/api/v1/models") return []

  if (pathname === "/api/v1/notifications/settings") return NOTIFICATION_SETTINGS

  if (pathname === "/api/v1/notifications/history") return NOTIFICATION_HISTORY

  if (pathname === "/api/v1/user-memory") return USER_MEMORY

  if (pathname === "/api/v1/routines")
    return BOTS.map((bot) => ({
      botId: bot.id,
      name: bot.name,
      routines: ROUTINES.filter((routine) => routine.botId === bot.id),
      error: null,
    }))

  const bot =
    /^\/api\/v1\/bots\/(\d+)\/(routines|memory-files|webhooks|secrets|rules|template)$/.exec(
      pathname,
    )

  if (bot) {
    const [, , read] = bot

    if (read === "routines") return ROUTINES.filter((routine) => routine.botId === 1)

    if (read === "memory-files") return MEMORY_FILES

    if (read === "webhooks") return WEBHOOKS

    if (read === "secrets") return []

    if (read === "rules") return {}

    if (read === "template") return null
  }

  if (pathname.startsWith("/api/")) return []

  return { error: "Not found." }
}

/** What an agents socket answers: the identity frame, its state, then each RPC by method name. */
function socketReply(agent: string, method: string): unknown {
  if (agent === "room-agent") {
    if (method === "messageTrail" || method === "history" || method === "historyAfter")
      return ROOM_STATE.messages
  }

  return BOT_ANSWERS[method] ?? null
}

/** One unmasked text frame, as RFC 6455 writes a message of at most 64 KiB. */
function frame(text: string): Buffer {
  const body = Buffer.from(text)
  const short = body.length < 126
  const header = short ? Buffer.alloc(2) : Buffer.alloc(4)

  header[0] = 0x81

  if (short) header[1] = body.length
  else {
    header[1] = 126
    header.writeUInt16BE(body.length, 2)
  }

  return Buffer.concat([header, body])
}

/** One client frame from the front of `bytes`: its text and how many bytes it took. */
function readFrame(bytes: Buffer): { text: string; length: number } | null {
  if (bytes.length < 2) return null

  const masked = ((bytes[1] ?? 0) & 0x80) !== 0
  let length = (bytes[1] ?? 0) & 0x7f
  let offset = 2

  if (length === 126) {
    if (bytes.length < 4) return null

    length = bytes.readUInt16BE(2)
    offset = 4
  }

  const mask = masked ? bytes.subarray(offset, offset + 4) : null

  if (masked) offset += 4

  if (bytes.length < offset + length) return null

  const body = Buffer.from(bytes.subarray(offset, offset + length))

  if (mask)
    for (let index = 0; index < body.length; index += 1)
      body[index] = (body[index] ?? 0) ^ (mask[index % 4] ?? 0)

  return { text: body.toString("utf8"), length: offset + length }
}

/**
 * Answers the page's reads so a screen renders with no API, database or session behind it: one
 * signed-in owner with bots, chats and a filled workspace. The agents sockets the shell opens are
 * real enough to serve an RPC: the page's chat, room and hub sockets each get their own answers.
 */
export async function startFixtureApi(): Promise<FixtureApi> {
  const sockets = new Set<Socket>()
  const requests: string[] = []
  let lag = { ms: 0, prefix: "" }
  const server: Server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://fixture").pathname

    requests.push(pathname)
    const body = JSON.stringify(answer(pathname))
    // The session is what a page waits on before it renders at all; a lag capture slows the reads
    // a screen shows a loading state for, not the shell's own.
    const held = lag.ms > 0 && pathname.startsWith(lag.prefix)
    const send = () => {
      response.writeHead(200, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      })
      response.end(body)
    }

    if (held) setTimeout(send, lag.ms)
    else send()
  })

  server.on("upgrade", (request, socket: Socket) => {
    const key = request.headers["sec-websocket-key"]

    if (typeof key !== "string") {
      socket.destroy()

      return
    }

    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    socket.on("error", () => sockets.delete(socket))

    const path = new URL(request.url ?? "/", "http://fixture").pathname
    const agent = /\/agents\/([^/]+)\//.exec(path)?.[1] ?? "bot-agent"

    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${createHash("sha1")
          .update(key + WEB_SOCKET_GUID)
          .digest("base64")}`,
        "",
        "",
      ].join("\r\n"),
    )
    socket.write(frame(JSON.stringify({ type: "cf_agent_identity", name: path, agent })))
    socket.write(
      frame(
        JSON.stringify({
          type: "cf_agent_state",
          state: agent === "room-agent" ? ROOM_STATE : agent === "user-hub" ? {} : {},
        }),
      ),
    )

    let buffered = Buffer.alloc(0)

    // A socket is a byte stream: a chunk may hold half a frame or three of them. Only whole frames
    // are consumed, and a frame this side cannot read is dropped, never thrown, so the page's
    // traffic cannot take the process down with it.
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk])

      try {
        for (let next = readFrame(buffered); next !== null; next = readFrame(buffered)) {
          buffered = buffered.subarray(next.length)

          let message: unknown

          try {
            message = JSON.parse(next.text)
          } catch {
            continue
          }

          if (typeof message !== "object" || message === null) continue

          const { type, id, method } = message as { type?: string; id?: string; method?: string }

          if (type !== "rpc" || typeof id !== "string" || typeof method !== "string") continue

          let answer: string

          try {
            answer = JSON.stringify({
              type: "rpc",
              id,
              success: true,
              result: socketReply(agent, method),
            })
          } catch (cause) {
            answer = JSON.stringify({
              type: "rpc",
              id,
              success: false,
              error: cause instanceof Error ? cause.message : "The fixture cannot answer.",
            })
          }

          socket.write(frame(answer))
        }
      } catch (cause) {
        // A frame this side cannot read leaves the buffer where it was and the socket open; the
        // page keeps the frames it already has.
        console.error(`The fixture socket dropped a chunk: ${String(cause)}`)
      }
    })
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))

  const address = server.address()

  if (address === null || typeof address === "string")
    throw new Error("The fixture API got no port")

  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    setLag: (ms, prefix = "/api/") => {
      lag = { ms, prefix }
    },
    stop: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()

        server.close(() => resolve())
      }),
  }
}
