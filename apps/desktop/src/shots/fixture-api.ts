import { createHash } from "node:crypto"
import { createServer, type Server } from "node:http"
import type { Socket } from "node:net"

/** The `Sec-WebSocket-Accept` suffix from RFC 6455. */
const WEB_SOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

/** The signed-in user every screen is rendered for. */
const SESSION = { id: "shot-user", email: "shots@localhost", name: "Shot User", role: "owner" }

/** A WebSocket frame's header length, and where its payload starts. */
function frameSize(buffer: Buffer): { size: number; opcode: number } | null {
  if (buffer.length < 2) return null

  const opcode = (buffer[0] ?? 0) & 0x0f
  const masked = ((buffer[1] ?? 0) & 0x80) !== 0
  let length = (buffer[1] ?? 0) & 0x7f
  let size = 2

  if (length === 126) {
    if (buffer.length < 4) return null

    length = buffer.readUInt16BE(2)
    size = 4
  } else if (length === 127) {
    if (buffer.length < 10) return null

    length = Number(buffer.readBigUInt64BE(2))
    size = 10
  }

  return { size: size + (masked ? 4 : 0) + length, opcode }
}

/**
 * Holds a page socket open. Data arrives in arbitrary chunks, so a frame is only read once the
 * whole of it is buffered; the payload is dropped, and a close frame closes the socket.
 */
function hold(socket: Socket): void {
  let pending = Buffer.alloc(0)

  socket.on("data", (chunk: Buffer) => {
    try {
      pending = Buffer.concat([pending, chunk])

      for (let frame = frameSize(pending); frame !== null; frame = frameSize(pending)) {
        if (pending.length < frame.size) return

        if (frame.opcode === 8) {
          socket.end()

          return
        }

        pending = pending.subarray(frame.size)
      }
    } catch {
      socket.destroy()
    }
  })
}

/** A fixture API the harness runs for the page: an origin to read from and to keep sockets on. */
export interface FixtureApi {
  origin: string
  /** Stops the server and the sockets the page still holds. */
  stop: () => Promise<void>
}

/** Reads that answer with an object rather than a list. */
const OBJECTS: Record<string, unknown> = {
  "/api/v1/notifications/settings": { timezone: "UTC", quietHours: null },
  "/api/v1/user-memory": { body: "", updatedAt: null },
}

/** The JSON body for a page read, or null for a path the fixture does not answer. */
function answer(pathname: string): unknown {
  if (pathname === "/api/v1/session") return SESSION

  if (pathname in OBJECTS) return OBJECTS[pathname]

  return pathname.startsWith("/api/v1/") ? [] : null
}

/**
 * Answers the page's reads so a screen renders with no API, database or session behind it: one
 * signed-in user, and every list empty. The agents sockets the shell opens are accepted and left
 * open, since a refused connection is a console error the harness would have to excuse.
 */
export async function startFixtureApi(): Promise<FixtureApi> {
  const sockets = new Set<Socket>()
  const server: Server = createServer((request, response) => {
    const body = answer(new URL(request.url ?? "/", "http://fixture").pathname)

    response.writeHead(body === null ? 404 : 200, { "Content-Type": "application/json" })
    response.end(JSON.stringify(body ?? { error: "The fixture API does not answer this path." }))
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
    hold(socket)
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
  })

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })

  const address = server.address()

  if (address === null || typeof address === "string")
    throw new Error("The fixture API got no port")

  return {
    origin: `http://127.0.0.1:${address.port}`,
    stop: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()

        server.close(() => resolve())
      }),
  }
}
