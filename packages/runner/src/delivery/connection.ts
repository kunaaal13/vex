import {
  FromRunner,
  RUNNER_ACCOUNT_DISABLED_CLOSE,
  RUNNER_PING,
  ToRunner,
} from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isFn, isString } from "@vex/core/utils/guards"
import type { z } from "zod"

import { runnerAuthorization, type RunnerConfig } from "../config"
import type { RunnerLog } from "../log"
import { retryDelay } from "./backoff"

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
  /** Stop active work, keeping the runner paired. */
  disabled?: () => void
  /** The hub welcomed a socket (true) or the socket went away (false). */
  attached?: (attached: boolean) => void
}

/**
 * Why a hub message did not parse, for the log: its `type` and the first schema issue (path and
 * message), never the message's values, which can carry prompts and tokens. Pure.
 */
export function unparsedReason(json: unknown, error: z.ZodError): string {
  const type = hasKey(json, "type") && isString(json.type) ? json.type.slice(0, 60) : "unknown"
  const issue = error.issues[0]
  const where = issue?.path.length ? issue.path.join(".") : "(root)"

  return `${type} (${where}: ${issue?.message ?? "invalid"})`
}

/**
 * Drops a socket at once. Bun's `terminate` does not wait on a peer that may be gone; Node's
 * WebSocket has only `close`, which is the best it can do.
 */
function dropSocket(socket: Pick<WebSocket, "close">): void {
  try {
    if (hasKey(socket, "terminate") && isFn(socket.terminate)) {
      socket.terminate()

      return
    }
  } catch {
    // If termination fails, still attempt the portable close handshake.
  }

  socket.close()
}

/**
 * The runner's one WebSocket to its RunnerHub, kept alive: reconnects with backoff, pings to
 * spot half-open sockets, and reports whether the hub has welcomed this socket yet.
 */
export class RunnerConnection {
  private socket: WebSocket | null = null
  private welcomed = false
  private attempt = 0
  private stopped = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly config: RunnerConfig,
    private readonly handlers: ConnectionHandlers,
    private readonly log: RunnerLog,
  ) {}

  /** Whether the hub has answered `hello` on a live socket, so turn messages can go out. */
  get attached(): boolean {
    return this.welcomed && this.socket?.readyState === WebSocket.OPEN
  }

  /** Opens the first connection; later ones follow on their own. */
  start(): void {
    this.connect()
  }

  /** Closes the socket for good: no more retries (unpairing, or the app quitting). */
  stop(): void {
    this.stopped = true

    if (this.retryTimer) clearTimeout(this.retryTimer)

    const socket = this.socket

    this.socket = null
    this.setWelcomed(false)

    if (socket) dropSocket(socket)
  }

  private setWelcomed(welcomed: boolean): void {
    if (this.welcomed === welcomed) return

    this.welcomed = welcomed
    this.handlers.attached?.(welcomed)
  }

  /** Sends a message if a socket is open; false when it could not (it is then the caller's to keep). */
  send(message: FromRunner): boolean {
    const socket = this.socket

    if (!socket || socket.readyState !== WebSocket.OPEN) return false

    try {
      socket.send(JSON.stringify(FromRunner.parse(message)))

      return true
    } catch (cause) {
      this.log.error(`Could not send ${message.type}: ${errorMessage(cause, "unknown error")}`)

      return false
    }
  }

  private connect(): void {
    if (this.stopped) return

    // Bun and Node both take `headers` here, beyond the browser's WebSocket API.
    const socket = new WebSocket(`${this.config.url.replace(/^http/, "ws")}/runner/connect`, {
      headers: { Authorization: runnerAuthorization(this.config) },
    })

    let openedAt = 0
    let heardAt = Date.now()
    let finished = false

    this.socket = socket
    this.setWelcomed(false)

    /** Ends this socket once, then schedules the next attempt. */
    const retry = (reason: string) => {
      if (finished) return

      finished = true
      clearInterval(pinger)
      clearTimeout(opening)

      if (this.socket === socket) {
        this.socket = null
        this.setWelcomed(false)
      }

      dropSocket(socket)

      if (this.stopped) return

      const stable = openedAt > 0 && Date.now() - openedAt >= STABLE_MS

      if (stable) this.attempt = 0

      const wait = retryDelay(this.attempt)

      this.attempt += 1
      this.log.info(`${reason}; retrying in ${Math.ceil(wait / 1000)}s`)
      this.retryTimer = setTimeout(() => this.connect(), wait)
    }

    const opening = setTimeout(() => retry("Could not reach Vex"), OPEN_TIMEOUT_MS)

    const pinger = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return

      // Only a hub that welcomed us answers pings; an older one is never judged on silence.
      const silent = this.welcomed && Date.now() - heardAt > SILENCE_MS

      if (silent) {
        retry("Vex stopped answering")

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
      this.log.info(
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
        this.log.error("Ignored a message from Vex that is not JSON")

        return
      }

      const parsed = ToRunner.safeParse(json)

      if (!parsed.success) {
        this.log.error(`Ignored a message from Vex: ${unparsedReason(json, parsed.error)}`)

        return
      }

      const message = parsed.data

      if (message.type === "pong") return

      if (message.type === "welcome") {
        this.setWelcomed(true)
        this.handlers.welcome(message)

        return
      }

      // The hub will replay a queued start after welcome confirms this connection.
      if (message.type === "turn.start" && !this.welcomed) return

      this.handlers.message(message)
    })

    socket.addEventListener("close", (event) => {
      if (event.code === CLOSE_REMOVED) {
        finished = true
        clearInterval(pinger)
        this.stopped = true
        this.setWelcomed(false)
        this.handlers.removed()

        return
      }

      if (event.code === RUNNER_ACCOUNT_DISABLED_CLOSE) this.handlers.disabled?.()

      retry(`Disconnected (${event.code})`)
    })

    socket.addEventListener("error", () => retry("Connection error"))
  }
}
