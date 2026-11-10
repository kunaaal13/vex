import { FromRunner, RUNNER_PING, ToRunner } from "@kriyabot/protocol/runner"
import { errorMessage } from "@kriyabot/shared/errors"
import { isString } from "@kriyabot/shared/guards"

import type { Config } from "./config"

/** The first retry waits about this long; each failure doubles it. */
const RETRY_BASE_MS = 1000

/** Retries never wait longer than this. */
const RETRY_CAP_MS = 60_000

/** A connection that stayed up this long counts as healthy: the next drop retries fast again. */
const STABLE_MS = 30_000

/** How often the runner pings the hub. */
const PING_EVERY_MS = 20_000

/**
 * A socket the hub has not been heard on for this long is treated as dead. After a laptop sleeps
 * the OS can drop the connection without a close event; this catches it.
 */
const SILENCE_MS = 50_000

/** A socket that has not opened by now is abandoned and retried. */
const OPEN_TIMEOUT_MS = 15_000

/** Close code the hub uses for a runner removed in Settings. */
const CLOSE_REMOVED = 4001

/** What the connection asks of the runner around it. */
export interface ConnectionHandlers {
  /** The `hello` to send on each new socket: built fresh, so it lists the turns live right now. */
  hello: () => Extract<FromRunner, { type: "hello" }>
  /** The hub's answer to `hello`; turn messages may flow after this. */
  welcome: (message: Extract<ToRunner, { type: "welcome" }>) => void
  /** Every other message from the hub. */
  message: (message: Exclude<ToRunner, { type: "welcome" | "pong" }>) => void
  /** The runner was removed in Settings: its token no longer works, so stop for good. */
  removed: () => void
}

/**
 * Jittered exponential backoff: between half and all of `base · 2^attempt`, capped, so many
 * runners coming back after an outage do not reconnect in lockstep.
 */
export function retryDelay(attempt: number): number {
  const ceiling = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** attempt)

  return Math.round(ceiling * (0.5 + Math.random() * 0.5))
}

/**
 * The runner's one WebSocket to its RunnerHub, kept alive: reconnects with backoff, pings to
 * spot half-open sockets, and reports whether the hub has welcomed this socket yet.
 */
export class RunnerConnection {
  private socket: WebSocket | null = null
  private welcomed = false
  private attempt = 0

  constructor(
    private readonly config: Config,
    private readonly handlers: ConnectionHandlers,
  ) {}

  /** Whether the hub has answered `hello` on a live socket, so turn messages can go out. */
  get attached(): boolean {
    return this.welcomed && this.socket?.readyState === WebSocket.OPEN
  }

  /** Opens the first connection; later ones follow on their own. */
  start(): void {
    this.connect()
  }

  /** Sends a message if a socket is open; false when it could not (it is then the caller's to keep). */
  send(message: FromRunner): boolean {
    const socket = this.socket

    if (!socket || socket.readyState !== WebSocket.OPEN) return false

    try {
      socket.send(JSON.stringify(FromRunner.parse(message)))

      return true
    } catch (cause) {
      console.error(`Could not send ${message.type}: ${errorMessage(cause, "unknown error")}`)

      return false
    }
  }

  private connect(): void {
    const socket = new WebSocket(`${this.config.url.replace(/^http/, "ws")}/runner/connect`, {
      headers: {
        Authorization: `Bearer ${this.config.userId}.${this.config.runnerId}.${this.config.secret}`,
      },
    })

    let openedAt = 0

    let heardAt = Date.now()

    let finished = false

    this.socket = socket
    this.welcomed = false

    /** Ends this socket once, then schedules the next attempt. */
    const retry = (reason: string) => {
      if (finished) return

      finished = true
      clearInterval(pinger)
      clearTimeout(opening)

      if (this.socket === socket) {
        this.socket = null
        this.welcomed = false
      }

      // Bun's terminate drops the socket at once; close() would wait on a peer that may be gone.
      socket.terminate()

      const stable = openedAt > 0 && Date.now() - openedAt >= STABLE_MS

      if (stable) this.attempt = 0

      const wait = retryDelay(this.attempt)

      this.attempt += 1
      console.log(`${reason}; retrying in ${Math.ceil(wait / 1000)}s`)
      setTimeout(() => this.connect(), wait)
    }

    const opening = setTimeout(() => retry("Could not reach Kriya"), OPEN_TIMEOUT_MS)

    const pinger = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return

      // Only a hub that welcomed us answers pings; an older one is never judged on silence.
      const silent = this.welcomed && Date.now() - heardAt > SILENCE_MS

      if (silent) {
        retry("Kriya stopped answering")

        return
      }

      socket.send(RUNNER_PING)
    }, PING_EVERY_MS)

    socket.addEventListener("open", () => {
      clearTimeout(opening)
      openedAt = Date.now()
      heardAt = openedAt

      const hello = this.handlers.hello()

      this.send(hello)
      console.log(
        `Connected to ${this.config.url} as "${this.config.name}" (${hello.engines.join(", ") || "no engines"})`,
      )
    })

    socket.addEventListener("message", (event) => {
      heardAt = Date.now()

      const raw = isString(event.data) ? event.data : new TextDecoder().decode(event.data)

      let json: unknown

      try {
        json = JSON.parse(raw)
      } catch {
        return
      }

      const parsed = ToRunner.safeParse(json)

      if (!parsed.success) return

      const message = parsed.data

      if (message.type === "pong") return

      if (message.type === "welcome") {
        this.welcomed = true
        this.handlers.welcome(message)

        return
      }

      this.handlers.message(message)
    })

    socket.addEventListener("close", (event) => {
      if (event.code === CLOSE_REMOVED) {
        finished = true
        clearInterval(pinger)
        this.handlers.removed()

        return
      }

      retry(`Disconnected (${event.code})`)
    })

    socket.addEventListener("error", () => retry("Connection error"))
  }
}
