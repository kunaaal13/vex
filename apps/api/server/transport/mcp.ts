import {
  AuthorizationError,
  CimdFetchError,
  getOAuthApi,
  type OAuthProviderOptions,
} from "@cloudflare/workers-oauth-provider"
import { botAgentName, roomAgentName } from "@vex/core/auth/access"
import { consentPage } from "@vex/core/mcp/consent-page"
import { hasKey, isArray, isString } from "@vex/core/utils/guards"
import { WorkosUnavailable, identify } from "@vex/server/auth/workos"
import { buildMcpServer, type VexMcpApi } from "@vex/server/mcp/mcp-tools"
import { isDisabled } from "@vex/server/usage/monthly-turns"
import { getAgentByName } from "agents"
import { createMcpHandler } from "agents/mcp"
import { z } from "zod"

/** What a connection's grant carries: whose account, and which app. */
const McpProps = z.object({ userId: z.string(), client: z.string() })

/** `/mcp`: a signed-in MCP client's requests, answered by tools bound to its user's objects. */
export const mcpApi = {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext & { props?: unknown; auth?: unknown },
  ) {
    const props = McpProps.safeParse(ctx.props)

    if (!props.success) return new Response("Unauthorized", { status: 401 })

    if (await isDisabled(env, props.data.userId))
      return new Response("Unauthorized", { status: 401 })

    const scopes =
      hasKey(ctx.auth, "scope") && isArray(ctx.auth.scope) ? ctx.auth.scope.filter(isString) : []

    const handle = createMcpHandler(() => buildMcpServer(vexMcpApi(env, props.data), scopes), {
      route: "/mcp",
    })

    return handle(request, env, ctx)
  },
}

/** The MCP tools' view of one user's Vex: their hub, bots and rooms. */
function vexMcpApi(env: Env, { userId, client }: z.infer<typeof McpProps>): VexMcpApi {
  const hub = () => getAgentByName(env.USER_HUB, userId)
  const bot = async (botId: number) => {
    const userHub = await hub()
    const known = await userHub.hasBot(botId)

    if (!known) throw new Error("This bot is no longer available")

    return getAgentByName(env.BOT_AGENT, botAgentName(userId, botId))
  }
  const room = async (roomId: number) => {
    const userHub = await hub()
    const known = await userHub.hasRoom(roomId)

    if (!known) throw new Error("This room is no longer available")

    return getAgentByName(env.ROOM_AGENT, roomAgentName(userId, roomId))
  }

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
        clientId: `mcp:${crypto.randomUUID()}`,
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
export async function authorize(
  request: Request,
  env: Env,
  options: OAuthProviderOptions<Env>,
): Promise<Response> {
  const oauth = getOAuthApi(options, env)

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
    if (error instanceof WorkosUnavailable) return new Response(error.message, { status: 503 })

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
