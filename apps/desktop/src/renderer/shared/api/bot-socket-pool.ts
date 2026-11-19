import { ServerMessage } from "@vex/core/protocol/bot-socket"
import { type FinalClose, finalCloseReason } from "@vex/core/shared/failure"
import { hasKey, isNumber, isString } from "@vex/core/shared/guards"
import { AgentClient } from "agents/client"

import { agentSocketTarget } from "@/shared/lib/desktop"

/** How a bot socket closed: `lost` reconnects on its own, the rest need the person. */
export type BotClose = "lost" | FinalClose

/** Narrow listeners share one validated stream without a React state/context broadcast. */
export interface BotListener {
  onOpen?: () => void
  /** How the socket closed; `ended` and `disabled` never reopen on their own. */
  onClose?: (close: BotClose) => void
  onMessage?: (message: ServerMessage) => void
}

/** The SDK surface used by the pool; injectable for connection lifecycle tests. */
export interface BotSocket {
  readyState: number
  call: <T>(method: string, args?: unknown[]) => Promise<T>
  addEventListener: (type: string, listener: (event: MessageEvent) => void) => void
  close: () => void
}

/** `WebSocket.OPEN`, spelled out: the global is missing in some runtimes and test doubles. */
export const SOCKET_OPEN = 1

/**
 * Close codes a server sends for a socket that will not come back. The agents SDK treats these as
 * terminal and stops reconnecting, so the socket behind them is dead until the person acts.
 */
function closedForGood(event: MessageEvent): boolean {
  if (!hasKey(event, "code") || !isNumber(event.code)) return false

  return event.code === 1008 || (event.code >= 4000 && event.code <= 4999)
}

/**
 * How a close reads. A terminal code carries the reason it closed: a session that ended, or an
 * account that is turned off. A terminal close with neither reason is read as an ended session,
 * since signing in again is the remedy that can still work.
 */
function closeKind(event: MessageEvent): BotClose {
  if (!closedForGood(event)) return "lost"

  const reason = hasKey(event, "reason") && isString(event.reason) ? event.reason : ""

  return finalCloseReason(reason) ?? "ended"
}

/** How long a socket outlives its last lease, so back-to-back commands share one handshake. */
export const IDLE_CLOSE_MS = 15_000

const SESSION_CHANGED = "Your session changed. Reload to continue."

/** A result arrived after its account, bot or observer was retired; the user should reload. */
export class SessionChangedError extends Error {
  constructor() {
    super(SESSION_CHANGED)
    this.name = "SessionChangedError"
  }
}

/** Options for one account's pool; everything but `userId` has a production default. */
export interface BotSocketPoolOptions {
  connect?: (name: string) => BotSocket
  /** Grace before an unleased socket closes; 0 closes at once. */
  idleMs?: number
  /** Every open; `first` is false for reconnects of the same connection. */
  onOpen?: (botId: number, first: boolean) => void
  onMessage?: (botId: number, message: ServerMessage) => void
}

interface Connection {
  socket: BotSocket
  listeners: Set<BotListener>
  leases: number
  active: boolean
  opened: boolean
  idle: ReturnType<typeof setTimeout> | null
}

function connectAgent(name: string): BotSocket {
  return new AgentClient({ ...agentSocketTarget(), agent: "bot-agent", name })
}

/** The frame's `type`, or what kept it from having one; never the payload. */
function frameType(parsed: unknown): string {
  return hasKey(parsed, "type") && isString(parsed.type) ? parsed.type : "unknown"
}

/**
 * Frames the agents SDK sends on every bot socket for its own use (RPC replies, identity, MCP
 * and state sync). `AgentClient` handles them; they are not ours to parse.
 */
function isSdkFrame(type: string): boolean {
  return type === "rpc" || type.startsWith("cf_agent_")
}

function parseFrame(data: unknown): ServerMessage | null {
  let parsed: unknown

  try {
    parsed = JSON.parse(String(data))
  } catch {
    if (import.meta.env.DEV) console.warn("Dropped an invalid bot frame", "unparseable")

    return null
  }

  const message = ServerMessage.safeParse(parsed)

  if (message.success) return message.data

  const type = frameType(parsed)

  if (import.meta.env.DEV && !isSdkFrame(type)) console.warn("Dropped an invalid bot frame", type)

  return null
}

/** Account-owned, reference-counted bot sockets. Constructing the pool performs no I/O. */
export function createBotSocketPool(
  userId: string,
  { connect = connectAgent, idleMs = IDLE_CLOSE_MS, onOpen, onMessage }: BotSocketPoolOptions = {},
) {
  const connections = new Map<number, Connection>()
  let closed = false

  /**
   * Points `botId` at a fresh socket. A reused connection keeps its listeners and leases, so the
   * chat already on it hears the new session instead of holding a socket nobody sends to.
   */
  function open(botId: number, reuse?: Connection): Connection {
    const socket = connect(`${userId}:${botId}`)

    const created: Connection = reuse ?? {
      socket,
      listeners: new Set(),
      leases: 0,
      active: true,
      opened: false,
      idle: null,
    }

    created.socket = socket
    created.active = true

    socket.addEventListener("open", () => {
      if (!created.active || created.socket !== socket) return

      const first = !created.opened

      created.opened = true
      onOpen?.(botId, first)

      for (const listener of created.listeners) listener.onOpen?.()
    })
    socket.addEventListener("close", (event) => {
      if (!created.active || created.socket !== socket) return

      const close = closeKind(event)

      // A terminal close never reopens itself. The entry stays while its listeners do, so the next
      // reader revives it on a fresh socket instead of leaving them on a dead one.
      if (close !== "lost") {
        created.active = false

        if (created.idle) clearTimeout(created.idle)

        created.idle = null

        if (created.listeners.size === 0 && connections.get(botId) === created)
          connections.delete(botId)
      }

      for (const listener of created.listeners) listener.onClose?.(close)
    })
    socket.addEventListener("message", (event) => {
      if (!created.active || created.socket !== socket) return

      const message = parseFrame(event.data)

      if (!message) return

      onMessage?.(botId, message)

      for (const listener of created.listeners) listener.onMessage?.(message)
    })

    return created
  }

  function acquire(botId: number): Connection {
    if (closed) throw new SessionChangedError()

    const entry = connections.get(botId) ?? open(botId)

    // A connection the server closed for good is revived in place, so a retry after `ended` is not
    // a fresh socket that nobody is listening to.
    if (!entry.active) open(botId, entry)

    connections.set(botId, entry)

    if (entry.idle) clearTimeout(entry.idle)

    entry.idle = null
    entry.leases += 1

    return entry
  }

  function retire(botId: number, entry: Connection) {
    entry.active = false
    entry.idle = null
    entry.socket.close()

    if (connections.get(botId) === entry) connections.delete(botId)
  }

  function release(botId: number, entry: Connection) {
    entry.leases -= 1

    if (entry.leases > 0) return

    // A dead connection waits only for its listeners: with none left, nothing can revive it.
    if (!entry.active) {
      if (entry.listeners.size === 0 && connections.get(botId) === entry) connections.delete(botId)

      return
    }

    if (idleMs <= 0) {
      retire(botId, entry)

      return
    }

    entry.idle = setTimeout(() => retire(botId, entry), idleMs)
  }

  return {
    /** Observes a bot's frames; the returned function releases the lease. A closed pool no-ops. */
    subscribe(botId: number, listener: BotListener): () => void {
      if (closed) return () => undefined

      const entry = acquire(botId)

      entry.listeners.add(listener)

      // A late consumer needs its own snapshot even when another consumer opened the socket.
      if (entry.socket.readyState === SOCKET_OPEN) listener.onOpen?.()

      return () => {
        entry.listeners.delete(listener)
        release(botId, entry)
      }
    },
    /** One RPC on the bot's shared socket; rejects with `SessionChangedError` after `close()`. */
    async call<T>(botId: number, method: string, args: unknown[] = []): Promise<T> {
      const entry = acquire(botId)
      const { socket } = entry

      try {
        // AgentClient queues pre-open calls and gives them the SDK's timeout/reconnect handling.
        const result = await socket.call<T>(method, args)

        if (!entry.active || entry.socket !== socket) throw new SessionChangedError()

        return result
      } finally {
        release(botId, entry)
      }
    },
    /** Starts a new handshake on request and keeps the bot's existing subscribers. */
    reconnect(botId: number) {
      const entry = connections.get(botId)

      if (!entry?.active || entry.socket.readyState === SOCKET_OPEN) return

      const previous = entry.socket

      open(botId, entry)
      previous.close()
    },
    /** Account teardown: closes every socket, cancels idle timers and refuses later use. */
    close() {
      closed = true

      for (const entry of connections.values()) {
        if (entry.idle) clearTimeout(entry.idle)

        entry.active = false
        entry.idle = null
        entry.listeners.clear()
        entry.socket.close()
      }

      connections.clear()
    },
  }
}

/** One pool belongs to one mounted authenticated account. */
export type BotSocketPool = ReturnType<typeof createBotSocketPool>
