import { botAgentName } from "@vex/core/auth/access"
import { verifyTurnToken } from "@vex/server/auth/turn-token"
import {
  GATEWAY_KEEPALIVE_MS,
  keepaliveChunk,
  keepaliveFor,
  sseMessage,
  streamFailure,
} from "@vex/server/tools/gateway"
import { isDisabled } from "@vex/server/usage/monthly-turns"
import { getAgentByName } from "agents"

import { readBody } from "./read-body"

/**
 * The largest tool request an engine may send: a JSON-RPC call with its arguments. Far above any
 * real call, far below what a Worker should buffer for one.
 */
const GATEWAY_BODY_MAX = 4 * 1024 * 1024

/** `/gw/mcp`: the tool gateway for engines outside the Worker. Auth is the turn token, not a session. */
export async function gateway(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 })

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? ""
  const claims = token ? await verifyTurnToken(env.GATEWAY_SECRET, token, Date.now()) : null

  if (!claims || (await isDisabled(env, claims.userId)))
    return new Response("Unauthorized", { status: 401 })

  const bytes = await readBody(request.body, GATEWAY_BODY_MAX)

  if (!bytes) return new Response("Request too large", { status: 413 })

  const body = new TextDecoder().decode(bytes)
  const bot = await getAgentByName(env.BOT_AGENT, botAgentName(claims.userId, claims.botId))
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
