import {
  AuthorizationError,
  CimdFetchError,
  getOAuthApi,
  OAuthProvider,
  type OAuthProviderOptions,
} from "@cloudflare/workers-oauth-provider"
import {
  type AgentTarget,
  botAgentName,
  ownsInstance,
  parseAgentPath,
  parseBotAgentName,
  parseRoomAgentName,
  roomAgentName,
} from "@vex/core/auth/access"
import { consentPage } from "@vex/core/mcp/consent-page"
import { AttachmentId } from "@vex/core/protocol/attachments"
import { hasKey, isArray, isString } from "@vex/core/shared/guards"
import {
  callbackOwnerKey,
  FIXED_CLIENT_CALLBACK_PATH,
  parseSignInState,
} from "@vex/core/tools/mcp-oauth-clients"
import { deliveryHeaders, parseWebhookPath, WEBHOOK_BODY_MAX } from "@vex/core/triggers/webhooks"
import { getAttachment } from "@vex/server/attachments/store"
import { identify } from "@vex/server/auth/session"
import { verifyTurnToken } from "@vex/server/auth/turn-token"
import { isDisabled } from "@vex/server/auth/usage"
import { buildMcpServer, type KriyabotApi, MCP_SCOPES, READ_SCOPE } from "@vex/server/mcp/mcp-tools"
import {
  GATEWAY_KEEPALIVE_MS,
  keepaliveChunk,
  keepaliveFor,
  sseMessage,
  streamFailure,
} from "@vex/server/tools/mcp-gateway"
import { getAgentByName, routeAgentRequest } from "agents"
import { createMcpHandler } from "agents/mcp"
import { z } from "zod"

import { api } from "./api/app"
import type { WebhookStatus } from "./durable-objects/bot-agent/webhooks"
import { pages } from "./pages"
import { readBody } from "./read-body"

/** `POST /runner/pair`'s body. */
const PairRunnerRequest = z.object({
  pairToken: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(80),
})

export { BotAgent } from "./durable-objects/bot-agent"

export { RoomAgent } from "./durable-objects/room-agent"

export { RunnerHub } from "./durable-objects/runner-hub"

export { Sandbox } from "./durable-objects/sandbox"

export { UserHub } from "./durable-objects/user-hub"

/**
 * `GET /runner/attachments/<id>`: a file the user attached, for their runner to put in the bot's
 * folder. The runner's own bearer token picks the user, so it reaches only that user's files.
 */
async function runnerAttachment(request: Request, env: Env, id: string): Promise<Response> {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? ""
  const [userId = "", runnerId = "", secret = ""] = token.split(".")

  const valid = userId
    ? await env.RUNNER_HUB.getByName(userId).verifyRunner(runnerId, secret)
    : false

  if (!valid) return new Response("Unauthorized", { status: 401 })

  if (await isDisabled(env.DB, userId)) return new Response("Unauthorized", { status: 401 })

  const attachmentId = AttachmentId.safeParse(id)

  const stored = attachmentId.success
    ? await getAttachment(env.BLOBS, userId, attachmentId.data)
    : null

  if (!stored) return new Response("Not found", { status: 404 })

  return new Response(stored.body.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(stored.ref.size),
    },
  })
}

/**
 * `/runner/...`: the local runner. `POST /runner/pair` spends a pairing token from Settings
 * (`<userId>.<code>`) and returns the runner's credentials; `/runner/connect` is its WebSocket,
 * authorised by `Bearer <userId>.<runnerId>.<secret>`; `/runner/attachments/<id>` serves files.
 */
async function runner(request: Request, env: Env, url: URL): Promise<Response> {
  const attachment = /^\/runner\/attachments\/([^/]+)$/.exec(url.pathname)?.[1]

  if (attachment && request.method === "GET") return runnerAttachment(request, env, attachment)

  if (url.pathname === "/runner/pair" && request.method === "POST") {
    const body = PairRunnerRequest.safeParse(await request.json().catch(() => null))

    if (!body.success)
      return Response.json({ error: "Send a pairing code and a name" }, { status: 400 })

    const [userId = "", code = ""] = body.data.pairToken.split(".")

    if (userId && (await isDisabled(env.DB, userId))) {
      return Response.json({ error: "That pairing code is wrong or expired" }, { status: 401 })
    }

    const paired = userId ? await env.RUNNER_HUB.getByName(userId).pair(code, body.data.name) : null

    if (!paired)
      return Response.json({ error: "That pairing code is wrong or expired" }, { status: 401 })

    return Response.json({ userId, runnerId: paired.runnerId, secret: paired.secret })
  }

  if (url.pathname === "/runner/connect") {
    const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? ""
    const [userId = "", runnerId = "", secret = ""] = token.split(".")

    if (!userId || !runnerId || !secret) return new Response("Unauthorized", { status: 401 })

    const forwarded = new Request(request)

    forwarded.headers.set("x-runner-id", runnerId)
    forwarded.headers.set("x-runner-secret", secret)
    forwarded.headers.set("x-runner-user", userId)

    return env.RUNNER_HUB.getByName(userId).fetch(forwarded)
  }

  return new Response("Not found", { status: 404 })
}

/**
 * `/connectors/oauth/callback`: where fixed-client servers (Google) return from sign-in. The server
 * id in `state` names the hub that started it; the hub checks the state and trades the code for
 * tokens, then the user lands on the connected page.
 */
async function mcpSignInCallback(env: Env, url: URL): Promise<Response> {
  const state = url.searchParams.get("state")
  const serverId = parseSignInState(state)?.serverId
  const userId = serverId ? await env.OAUTH_KV.get(callbackOwnerKey(serverId)) : null
  const done = new URL("/server-connected", env.BETTER_AUTH_URL)

  if (!state || !userId || (await isDisabled(env.DB, userId))) {
    done.searchParams.set("error", "expired")

    return Response.redirect(done.toString(), 302)
  }

  const finished = await (
    await getAgentByName(env.USER_HUB, userId)
  )
    .finishGrant({
      state,
      code: url.searchParams.get("code"),
      error: url.searchParams.get("error"),
    })
    .then(() => true)
    .catch(() => false)

  if (!finished) done.searchParams.set("error", "failed")

  return Response.redirect(done.toString(), 302)
}

/**
 * `/hooks/...`: a webhook delivery. The URL is the credential, plus a signature of the raw
 * body when the webhook requires one; the BotAgent checks both.
 */
async function webhook(request: Request, env: Env, url: URL): Promise<Response> {
  const target = parseWebhookPath(url.pathname)

  if (!target) return new Response("Not found", { status: 404 })

  if (await isDisabled(env.DB, target.userId)) return new Response("Not found", { status: 404 })

  if (request.method !== "POST") return new Response("Use POST", { status: 405 })

  const declared = Number(request.headers.get("Content-Length") ?? "0")

  if (declared > WEBHOOK_BODY_MAX) return new Response("Body too large", { status: 413 })

  const body = await readBody(request.body, WEBHOOK_BODY_MAX)

  if (!body) return new Response("Body too large", { status: 413 })

  const bot = await getAgentByName(env.BOT_AGENT, botAgentName(target.userId, target.botId))

  const status = await bot.webhookDelivery(target.hookId, target.secret, {
    body,
    headers: deliveryHeaders(request.headers),
  })

  const text = {
    200: "Received; nothing to run",
    202: "Accepted",
    401: "Missing, invalid or expired signature",
    404: "Not found",
    409: "Busy with the last delivery; retry shortly",
  } satisfies Record<WebhookStatus, string>

  return new Response(text[status], { status })
}

/** `/gw/mcp`: the tool gateway for engines outside the Worker. Auth is the turn token, not a session. */
async function gateway(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 })

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? ""
  const claims = token ? await verifyTurnToken(env.GATEWAY_SECRET, token, Date.now()) : null

  if (!claims || (await isDisabled(env.DB, claims.userId)))
    return new Response("Unauthorized", { status: 401 })

  const bot = await getAgentByName(env.BOT_AGENT, botAgentName(claims.userId, claims.botId))
  const body = await request.text()
  const keepalive = keepaliveOf(body)
  const streams = request.headers.get("Accept")?.includes("text/event-stream") ?? false

  // A tool call can wait minutes on a card: stream it, with a sign of life every 20 s.
  if (keepalive && streams) return streamedCall(bot.gatewayRequest(claims.turnId, body), keepalive)

  const response = await bot.gatewayRequest(claims.turnId, body)

  return response === null
    ? new Response(null, { status: 202 })
    : new Response(response, { headers: { "Content-Type": "application/json" } })
}

/** The keepalive a request body's `tools/call` asks for, or null when it is none (or not JSON). */
function keepaliveOf(body: string) {
  try {
    return keepaliveFor(JSON.parse(body))
  } catch {
    return null
  }
}

/**
 * A `tools/call` answered as Server-Sent Events: keepalives (`keepaliveChunk`) until the result,
 * then the result as one message. A dropped connection stops the keepalives; the call itself goes
 * on, and a resent request joins it (the BotAgent's `gatewayCalls`).
 */
function streamedCall(
  pending: Promise<string | null>,
  keepalive: NonNullable<ReturnType<typeof keepaliveFor>>,
): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const encoder = new TextEncoder()
  let beat = 0

  const write = (text: string) => writer.write(encoder.encode(text)).catch(() => undefined)

  const timer = setInterval(() => {
    beat += 1
    void write(keepaliveChunk(keepalive.progressToken, beat))
  }, GATEWAY_KEEPALIVE_MS)

  void (async () => {
    try {
      const response = await pending

      if (response !== null) await write(sseMessage(response))
    } catch {
      await write(sseMessage(streamFailure(keepalive.id)))
    } finally {
      clearInterval(timer)
      await writer.close().catch(() => undefined)
    }
  })()

  return new Response(readable, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  })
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

/** Vex's own routes: the gateway, hooks, runners, API, MCP sign-in, agents, then the pages. */
const app = {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === "/gw/mcp") return gateway(request, env)

    if (url.pathname === OAUTH_AUTHORIZE) return authorize(request, env)

    if (url.pathname === `/${FIXED_CLIENT_CALLBACK_PATH}`) return mcpSignInCallback(env, url)

    if (url.pathname.startsWith("/hooks/")) return webhook(request, env, url)

    if (url.pathname.startsWith("/runner/")) return runner(request, env, url)

    if (url.pathname.startsWith("/api/")) return api.fetch(request, env)

    const target = parseAgentPath(new URL(request.url).pathname)

    if (!target) return pages.fetch(request, env)

    // The app uses the hibernating wire, where every message can be authorized.
    if (url.searchParams.get("__agents_transport") === "capnweb")
      return new Response("Unsupported transport", { status: 400 })

    const user = await identify(request, env)

    if (!user) return new Response("Unauthorized", { status: 401 })

    if (!ownsInstance(user.id, target)) return new Response("Forbidden", { status: 403 })

    const known = await knownAgent(env, user.id, target)

    if (!known) return new Response("Not found", { status: 404 })

    return (await routeAgentRequest(request, env)) ?? new Response("Not found", { status: 404 })
  },
} satisfies ExportedHandler<Env>

// ── Vex as an MCP server ──────────────────────────────────────────────

const OAUTH_AUTHORIZE = "/oauth/authorize"

/** What a connection's grant carries: whose account, and which app. */
const McpProps = z.object({ userId: z.string(), client: z.string() })

/** `/mcp`: a signed-in MCP client's requests, answered by tools bound to its user's objects. */
const mcpApi = {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext & { props?: unknown; auth?: unknown },
  ) {
    const props = McpProps.safeParse(ctx.props)

    if (!props.success) return new Response("Unauthorized", { status: 401 })

    if (await isDisabled(env.DB, props.data.userId))
      return new Response("Unauthorized", { status: 401 })

    const scopes =
      hasKey(ctx.auth, "scope") && isArray(ctx.auth.scope) ? ctx.auth.scope.filter(isString) : []

    const handle = createMcpHandler(() => buildMcpServer(kriyabotApi(env, props.data), scopes), {
      route: "/mcp",
    })

    return handle(request, env, ctx)
  },
}

/** The MCP tools' view of one user's Vex: their hub, bots and rooms. */
function kriyabotApi(env: Env, { userId, client }: z.infer<typeof McpProps>): KriyabotApi {
  const hub = () => getAgentByName(env.USER_HUB, userId)
  const bot = (botId: number) => getAgentByName(env.BOT_AGENT, botAgentName(userId, botId))
  const room = (roomId: number) => getAgentByName(env.ROOM_AGENT, roomAgentName(userId, roomId))

  return {
    listBots: async () =>
      (await (await hub()).listBots()).map((entry) => ({
        id: entry.id,
        name: entry.name,
        role: entry.role,
        engine: entry.engineId,
      })),
    listRooms: async () => {
      const userHub = await hub()
      const bots = await userHub.listBots()

      return (await userHub.listRooms()).map((entry) => ({
        id: entry.id,
        name: entry.name,
        bots: entry.botIds.flatMap(
          (id) => bots.find((candidate) => candidate.id === id)?.name ?? [],
        ),
      }))
    },
    inbox: async () => (await hub()).inbox(),
    listChats: async (botId) =>
      (await (await bot(botId)).listThreads()).map((thread) => ({
        id: thread.id,
        title: thread.title ?? "New chat",
        lastAt: thread.lastAt,
      })),
    readChat: async (botId, chatId, limit) => (await bot(botId)).chatTranscript(chatId, limit),
    listRoutines: async (botId) =>
      (await (await bot(botId)).listRoutines()).map((routine) => ({
        id: routine.id,
        name: routine.name,
        paused: routine.paused,
      })),
    messageBot: async (botId, text, chatId) => {
      const result = await (
        await bot(botId)
      ).mcpMessage({
        threadId: chatId,
        text,
        clientId: crypto.randomUUID(),
        client,
      })

      return { chatId: result.threadId, reply: result.reply, status: result.status }
    },
    answerCard: async (botId, cardId, allow) => {
      await (await bot(botId)).answer({ cardId, decision: allow ? "allow" : "deny" })
    },
    runRoutine: async (botId, routineId) => ({
      chatId: (await (await bot(botId)).runRoutineNow({ id: routineId })).threadId,
    }),
    messageRoom: async (roomId, text) => {
      await (await room(roomId)).send({ text, clientId: crypto.randomUUID() })
    },
    readRoom: async (roomId, limit) => (await room(roomId)).recent(limit),
  }
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/**
 * `/oauth/authorize`: an MCP client asks to connect. The user signs in with their Vex session
 * (sent to sign-in and back if needed), sees who is asking and where access goes, and allows or
 * denies. Uses the OAuth library's consent helpers, so the form cannot be forged or replayed.
 */
async function authorize(request: Request, env: Env): Promise<Response> {
  const oauth = getOAuthApi(oauthOptions(env), env)

  try {
    const user = await identify(request, env)

    if (!user) {
      const back = new URL(request.url)

      return Response.redirect(
        new URL(
          `/sign-in?redirect=${encodeURIComponent(back.pathname + back.search)}`,
          request.url,
        ),
        302,
      )
    }

    if (request.method === "POST") {
      const form = await request.formData()
      const handle = formValue(form, "handle")

      if (formValue(form, "decision") !== "approve") {
        const denied = await oauth.denyConsent(request, handle)

        return new Response(null, { status: 302, headers: denied.headers })
      }

      const approved = await oauth.approveConsent(request, handle, {
        scope: form.getAll("scope").filter(isString),
      })

      const client = await oauth.lookupClient(approved.request.clientId)

      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: user.id,
        metadata: { email: user.email },
        scope: approved.request.scope,
        props: { userId: user.id, client: client?.clientName ?? "MCP app" },
      })

      approved.headers.set("Location", redirectTo)

      return new Response(null, { status: 302, headers: approved.headers })
    }

    const authRequest = await oauth.parseAuthRequest(request)
    const details = await oauth.describeConsent(authRequest)
    const consent = await oauth.beginConsent(authRequest)

    consent.headers.set("Content-Type", "text/html; charset=utf-8")

    return new Response(consentPage(details, consent.handle, user.email), {
      headers: consent.headers,
    })
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) {
      return Response.redirect(error.redirectTo, 302)
    }

    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      const message =
        error instanceof AuthorizationError ? error.description : "This app could not be verified."

      return new Response(`${escapeHtml(message)} Start connecting again from the app.`, {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      })
    }

    throw error
  }
}

const formValue = (form: FormData, name: string) => {
  const value = form.get(name)

  return isString(value) ? value : ""
}

/**
 * The OAuth server MCP clients sign in through; `/mcp` accepts only its tokens. The resource is the
 * app's own `/mcp`, so the options depend on where it runs (`BETTER_AUTH_URL`).
 */
function oauthOptions(env: Env): OAuthProviderOptions<Env> {
  return {
    apiRoute: "/mcp",
    apiHandler: mcpApi,
    defaultHandler: app,
    authorizeEndpoint: OAUTH_AUTHORIZE,
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    scopesSupported: [...MCP_SCOPES],
    requiredScopes: [READ_SCOPE],
    resourceMetadata: { resource: `${env.BETTER_AUTH_URL}/mcp` },
  }
}

/** One provider per isolate, made on the first request (its options need `env`). */
let provider: OAuthProvider<Env> | undefined

export default {
  fetch(request, env, ctx) {
    provider ??= new OAuthProvider<Env>(oauthOptions(env))

    return provider.fetch(request, env, ctx)
  },
} satisfies ExportedHandler<Env>
