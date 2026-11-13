import { type JsonValue, toJsonValue } from "@kriyabot/protocol/json"
import type { ToolDef } from "@kriyabot/protocol/tool-catalog"
import { hasKey, isNumber, isObject, isString } from "@kriyabot/shared/guards"

import { callFingerprint } from "./loop-guard"

type JsonRpcId = string | number | null

/** What the gateway needs from the turn it serves; the BotAgent supplies both. */
export interface GatewayTurn {
  tools: readonly ToolDef[]
  /** `requestId` is the JSON-RPC id of the `tools/call`, the same on a resent request. */
  callTool: (
    name: string,
    args: JsonValue,
    requestId: JsonRpcId,
  ) => Promise<{ ok: boolean; output: string }>
}

/**
 * A stable call id for one `tools/call` through the gateway: a hash of the turn, the JSON-RPC
 * request id and the call's fingerprint (name plus key-sorted arguments). A resent request (same
 * id, same arguments) gets the same call id, so idempotent stores such as commitments replay it;
 * a deliberate second identical call is a new request with a new id, so it still runs.
 */
export async function gatewayCallId(
  turnId: number,
  requestId: JsonRpcId,
  name: string,
  args: JsonValue,
): Promise<string> {
  const text = JSON.stringify([turnId, requestId, callFingerprint(name, args)])
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"))

  return `gw-${hex.join("").slice(0, 32)}`
}

const SERVER_INFO = { name: "kriyabot", version: "1.0.0" }

/** What the gateway answers each method it handles with. */
type GatewayResult =
  | {
      protocolVersion: string
      capabilities: { tools: { listChanged: boolean } }
      serverInfo: typeof SERVER_INFO
    }
  | Record<string, never>
  | { tools: Pick<ToolDef, "name" | "description" | "inputSchema">[] }
  | { content: { type: "text"; text: string }[]; isError: boolean }

/** A JSON-RPC 2.0 answer from the gateway: a method's result or an error. */
export type GatewayResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: GatewayResult }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string } }

/** A JSON-RPC 2.0 notification the gateway streams while a call waits. */
export interface GatewayProgress {
  jsonrpc: "2.0"
  method: "notifications/progress"
  params: { progressToken: string | number; progress: number; message: string }
}

const result = (id: JsonRpcId, value: GatewayResult): GatewayResponse => ({
  jsonrpc: "2.0",
  id,
  result: value,
})

const failure = (id: JsonRpcId, code: number, message: string): GatewayResponse => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
})

/**
 * One MCP JSON-RPC message for a running turn (Streamable HTTP, stateless, JSON responses).
 * Returns the response, or null for a notification. Handles `initialize`, `ping`, `tools/list`
 * and `tools/call`; everything else is "method not found".
 */
export async function handleGatewayMessage(
  message: unknown,
  turn: GatewayTurn,
): Promise<GatewayResponse | null> {
  if (!isObject(message) || message.jsonrpc !== "2.0" || !isString(message.method)) {
    return failure(null, -32_600, "Invalid request")
  }

  const id: JsonRpcId =
    hasKey(message, "id") && (isString(message.id) || isNumber(message.id)) ? message.id : null

  if (!hasKey(message, "id")) return null

  const params = isObject(message.params) ? message.params : {}

  switch (message.method) {
    case "initialize": {
      return result(id, {
        protocolVersion: isString(params.protocolVersion) ? params.protocolVersion : "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      })
    }

    case "ping": {
      return result(id, {})
    }

    case "tools/list": {
      return result(id, {
        tools: turn.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
      })
    }

    case "tools/call": {
      if (!isString(params.name)) return failure(id, -32_602, "tools/call needs a name")

      const outcome = await turn.callTool(params.name, toJsonValue(params.arguments ?? {}), id)

      return result(id, { content: [{ type: "text", text: outcome.output }], isError: !outcome.ok })
    }

    default: {
      return failure(id, -32_601, `Method not found: ${message.method}`)
    }
  }
}

/** How often a long `tools/call` streams a sign of life, well inside the CLIs' 60 s MCP timeout. */
export const GATEWAY_KEEPALIVE_MS = 20_000

/**
 * The `tools/call` progress token the client asked for (`params._meta.progressToken`), or null.
 * Only a `tools/call` can wait long (cards, handoffs, questions), so only it streams.
 */
export function keepaliveFor(
  message: unknown,
): { id: JsonRpcId; progressToken: string | number | null } | null {
  if (!isObject(message) || message.method !== "tools/call") return null

  const id =
    hasKey(message, "id") && (isString(message.id) || isNumber(message.id)) ? message.id : null

  const params = isObject(message.params) ? message.params : {}
  // MCP names the field `_meta`.
  const meta = isObject(params["_meta"]) ? params["_meta"] : {}
  const token = meta.progressToken

  return { id, progressToken: isString(token) || isNumber(token) ? token : null }
}

/** The error a streamed call ends with when the BotAgent could not answer it. */
export function streamFailure(id: JsonRpcId): GatewayResponse {
  return failure(id, -32_000, "The call failed. Try it again.")
}

/** One Server-Sent Event carrying a JSON-RPC message, as Streamable HTTP sends it. */
export function sseMessage(message: GatewayResponse | GatewayProgress | string): string {
  const data = isString(message) ? message : JSON.stringify(message)

  return `event: message\ndata: ${data}\n\n`
}

/**
 * What a waiting call sends every `GATEWAY_KEEPALIVE_MS`: a progress notification when the client
 * gave a token (clients that reset their timeout on progress keep waiting), else an SSE comment,
 * which keeps the connection open but is not a message.
 */
export function keepaliveChunk(progressToken: string | number | null, beat: number): string {
  if (progressToken === null) return `: waiting ${beat}\n\n`

  return sseMessage({
    jsonrpc: "2.0",
    method: "notifications/progress",
    params: { progressToken, progress: beat, message: "Waiting for the user or a long tool" },
  })
}
