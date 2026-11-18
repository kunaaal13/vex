import { createHash } from "node:crypto"
import { existsSync, readFileSync, statSync } from "node:fs"
import { createServer, type Server, type ServerResponse } from "node:http"
import type { Socket } from "node:net"
import { extname, join, normalize } from "node:path"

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

/** What a fixture run can change about the server it gets. */
export interface FixtureOptions {
  /**
   * Serves this folder's files for every path that is not an API read or an agents socket, so a
   * browser loads the built page from the same origin its sockets use.
   */
  web?: string
}

/** A fixture API the harness runs for the page: an origin to read from and to keep sockets on. */
export interface FixtureApi {
  origin: string
  /**
   * Holds the answers to `prefix` back by `ms`, so a capture can be taken while the page is still
   * waiting: the only way a still frame shows whether loading text is delayed. Holding the shell's
   * own reads back as well would photograph a blank window instead.
   */
  setLag: (ms: number, prefix?: string) => void
  /** Replaces the events a chat's `subscribe` answers with, for a thread of any length. */
  setEvents: (events: readonly unknown[]) => void
  /** Sends records on every bot socket the way a streaming turn does. */
  push: (records: readonly unknown[]) => void
  /** What the page asked for, in order, so a run can show which reads it made. */
  requests: readonly string[]
  /** Stops the server and the sockets the page still holds. */
  stop: () => Promise<void>
}

/** A file's content type by extension, for the handful a built page is made of. */
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
}

/** A chat's transcript as `subscribe` answers it; a run can replace it with a longer one. */
let transcript: readonly unknown[] = CHAT_EVENTS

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
    get events() {
      return transcript
    },
    get cursor() {
      return transcript.length
    },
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

/** One unmasked text frame, as RFC 6455 writes it: 7-bit, 16-bit or 64-bit length. */
function frame(text: string): Buffer {
  const body = Buffer.from(text)
  const header = Buffer.alloc(body.length < 126 ? 2 : body.length < 65_536 ? 4 : 10)

  header[0] = 0x81

  if (body.length < 126) header[1] = body.length
  else if (body.length < 65_536) {
    header[1] = 126
    header.writeUInt16BE(body.length, 2)
  } else {
    header[1] = 127
    header.writeBigUInt64BE(BigInt(body.length), 2)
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
 * Writes a built file for `pathname`, or the page's `index.html` for a route path, so the app's own
 * router decides what the address shows.
 */
function servePage(root: string, pathname: string, response: ServerResponse): void {
  const requested = join(root, normalize(pathname))
  const file =
    existsSync(requested) && statSync(requested).isFile() ? requested : join(root, "index.html")
  const type = CONTENT_TYPES[extname(file)] ?? "application/octet-stream"

  response.writeHead(200, { "Content-Type": type })
  response.end(readFileSync(file))
}

/**
 * Answers the page's reads so a screen renders with no API, database or session behind it: one
 * signed-in owner with bots, chats and a filled workspace. The agents sockets the shell opens are
 * real enough to serve an RPC: the page's chat, room and hub sockets each get their own answers.
 */
export async function startFixtureApi(options: FixtureOptions = {}): Promise<FixtureApi> {
  const sockets = new Set<Socket>()
  const agentSockets = new Set<Socket>()
  const requests: string[] = []
  let lag = { ms: 0, prefix: "" }
  const server: Server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://fixture").pathname

    requests.push(pathname)

    if (options.web && !pathname.startsWith("/api/") && !pathname.startsWith("/agents/")) {
      servePage(options.web, pathname, response)

      return
    }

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
    socket.on("close", () => {
      sockets.delete(socket)
      agentSockets.delete(socket)
    })
    socket.on("error", () => {
      sockets.delete(socket)
      agentSockets.delete(socket)
    })

    const path = new URL(request.url ?? "/", "http://fixture").pathname
    const agent = /\/agents\/([^/]+)\//.exec(path)?.[1] ?? "bot-agent"

    if (agent === "bot-agent") agentSockets.add(socket)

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
    setEvents: (events) => {
      transcript = events
    },
    push: (records) => {
      const message = frame(JSON.stringify({ type: "events", threadId: 1, events: records }))

      for (const socket of agentSockets) if (!socket.destroyed) socket.write(message)
    },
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
