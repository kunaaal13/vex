import {
  type AgentTarget,
  ownsInstance,
  parseBotAgentName,
  parseRoomAgentName,
} from "@vex/core/auth/access"
import { isPromise } from "@vex/core/utils/guards"
import { isHandoffNonce } from "@vex/server/auth/desktop-handoff"
import {
  WorkosUnavailable,
  accountSessionAccess,
  accountSessionLive,
  identifySession,
} from "@vex/server/auth/workos"
import {
  type Connection,
  callable,
  getAgentByName,
  getCurrentAgent,
  routeAgentRequest,
} from "agents"
import { z } from "zod"

import {
  broadcastToSessionSockets,
  closeSessionSocket,
  closeSessionSockets,
  type SessionSocketState,
} from "./agent-sockets"

const SESSION_HEADER = "x-vex-agent-session"
const SESSION_TAG_PREFIX = "vex-session:"
const SESSION_TAG = /^vex-session:([A-Za-z0-9_-]{43}):([1-9]\d{0,14})(?::([1-9]\d{0,14}))?$/

/** The exact socket credential to close, or undefined to close every socket on the account. */
export const SocketSessionHash = z.string().refine(isHandoffNonce).optional()

/** Persist the verified session hash and fixed local expiry through socket hibernation. */
export function agentSessionTags(request: Request): string[] {
  const tag = request.headers.get(SESSION_HEADER) ?? ""

  return SESSION_TAG.test(tag) ? [tag] : []
}

function parseSessionTag(tag: string) {
  const [, hash, expiresAt, sessionExpiresAt] = SESSION_TAG.exec(tag) ?? []

  if (!hash || !expiresAt) return null

  return {
    hash,
    expiresAt: Number(expiresAt),
    sessionExpiresAt: Number(sessionExpiresAt ?? expiresAt),
  }
}

function sessionFromTags(tags: readonly string[]) {
  // Agents always adds the connection ID as a tag. It may come from the client.
  if (tags.length < 2) return null

  const sessionTags = tags.filter((tag) => tag.startsWith(SESSION_TAG_PREFIX))

  return sessionTags.length === 1 ? parseSessionTag(sessionTags[0] ?? "") : null
}

function socketState(tags: readonly string[]): SessionSocketState {
  const session = sessionFromTags(tags)
  const now = Date.now()

  if (!session || session.sessionExpiresAt <= now) return "ended"

  return session.expiresAt > now ? "open" : "renew"
}

/** Check the fixed expiry before the SDK sends a new connection its initial state. */
export function agentSessionReady(connection: Connection): boolean {
  return socketState(connection.tags) === "open"
}

/** Recheck the Worker's credential at socket admission before the agent sends any state. */
export async function agentUpgradeLive(
  env: Env,
  userId: string,
  request: Request,
): Promise<boolean> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return true

  const session = parseSessionTag(request.headers.get(SESSION_HEADER) ?? "")

  if (!session || session.expiresAt <= Date.now()) return false

  return accountSessionLive(env, userId, session.hash)
}

/** An open socket can dispatch only while the particular session that opened it is live. */
export async function authorizeAgentMessage(
  env: Env,
  userId: string,
  socket: WebSocket,
  tags: readonly string[],
): Promise<boolean> {
  const session = sessionFromTags(tags)
  const access = session ? await accountSessionAccess(env, userId, session.hash) : "ended"

  if (access === "open" && session && session.expiresAt > Date.now()) return true

  closeSessionSocket(socket, access === "ended" ? "ended" : "renew")

  return false
}

/** Check session expiry immediately before the SDK writes a callable's reply. */
export function sessionCallable() {
  return <Instance, Args extends unknown[], Result>(
    method: (this: Instance, ...args: Args) => Result,
    context: ClassMethodDecoratorContext,
  ) => {
    function guarded(this: Instance, ...args: Args): Result
    function guarded(this: Instance, ...args: Args): Result | Promise<Awaited<Result>> {
      const { connection } = getCurrentAgent()
      const checkExpiry = () => {
        if (connection?.readyState !== WebSocket.OPEN) return

        const state = socketState(connection.tags)

        if (state !== "open") closeSessionSocket(connection, state)
      }

      try {
        const result = method.apply(this, args)

        // Native Durable Object RPC fulfills through a thenable.
        if (connection && isPromise(result))
          return Promise.resolve<Result>(result).finally(checkExpiry)

        checkExpiry()

        return result
      } catch (cause) {
        checkExpiry()

        throw cause
      }
    }

    // Agents uses the function prototype to detect async methods on native DO RPC.
    Object.setPrototypeOf(guarded, Object.getPrototypeOf(method))

    return callable()(guarded, context)
  }
}

/** Deliver server broadcasts only to current sockets, using their persisted expiry without I/O. */
export function broadcastToAgentSessions(
  connections: Iterable<Connection>,
  message: string | ArrayBuffer | ArrayBufferView,
  without?: string[],
): void {
  broadcastToSessionSockets(
    connections,
    message,
    (connection) => socketState(connection.tags),
    without,
  )
}

/** End every open socket for the specified credential, or every socket when omitted. */
export function closeAgentSessions(connections: Iterable<Connection>, tokenHash?: string): void {
  closeSessionSockets(
    connections,
    1008,
    "Session ended",
    (connection) => !tokenHash || sessionFromTags(connection.tags)?.hash === tokenHash,
  )
}

/**
 * A bot or room socket reaches only a bot or room the user's hub still has, so a deleted or
 * made-up id never wakes an empty BotAgent or RoomAgent. Hubs pass through; ownership is already
 * checked.
 */
async function knownAgent(env: Env, userId: string, target: AgentTarget): Promise<boolean> {
  if (target.agent === "bot-agent") {
    const bot = parseBotAgentName(target.instance)

    if (!bot) return false

    return (await getAgentByName(env.USER_HUB, userId)).hasBot(bot.botId)
  }

  if (target.agent === "room-agent") {
    const room = parseRoomAgentName(target.instance)

    if (!room) return false

    return (await getAgentByName(env.USER_HUB, userId)).hasRoom(room.roomId)
  }

  return true
}

/** Authorizes an agent socket against the current account and roster before forwarding it. */
export async function agentRequest(
  request: Request,
  env: Env,
  url: URL,
  target: AgentTarget,
): Promise<Response> {
  const origin = request.headers.get("Origin")
  const bearer = /^Bearer \S+$/i.test(request.headers.get("Authorization") ?? "")

  if (origin && !bearer && origin !== new URL(env.VEX_ORIGIN).origin) {
    return new Response("Forbidden", { status: 403 })
  }

  // The app uses the hibernating wire, where every message can be authorized.
  if (url.searchParams.get("__agents_transport") === "capnweb")
    return new Response("Unsupported transport", { status: 400 })

  const session = await identifySession(request, env).catch((error: unknown) => {
    if (error instanceof WorkosUnavailable) return error

    throw error
  })

  if (session instanceof WorkosUnavailable) return new Response(session.message, { status: 503 })

  if (!session) return new Response("Unauthorized", { status: 401 })

  if (!ownsInstance(session.identity.id, target)) return new Response("Forbidden", { status: 403 })

  const known = await knownAgent(env, session.identity.id, target)

  if (!known) return new Response("Not found", { status: 404 })

  const routed = await routeAgentRequest(request, env, {
    onBeforeConnect(upgrade) {
      if (session.expiresAt <= Date.now()) return new Response("Unauthorized", { status: 401 })

      upgrade.headers.delete("Authorization")
      upgrade.headers.delete("Cookie")
      upgrade.headers.set(
        SESSION_HEADER,
        `${SESSION_TAG_PREFIX}${session.tokenHash}:${session.expiresAt}:${session.sessionExpiresAt}`,
      )

      return upgrade
    },
  })

  return routed ?? new Response("Not found", { status: 404 })
}
