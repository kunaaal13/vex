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
    args: unknown,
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
  args: unknown,
): Promise<string> {
  const text = JSON.stringify([turnId, requestId, callFingerprint(name, args)])

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))

  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"))

  return `gw-${hex.join("").slice(0, 32)}`
}

const SERVER_INFO = { name: "kriyabot", version: "1.0.0" }

const result = (id: JsonRpcId, value: unknown) => ({ jsonrpc: "2.0", id, result: value })

const failure = (id: JsonRpcId, code: number, message: string) => ({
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
): Promise<object | null> {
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

      const outcome = await turn.callTool(params.name, params.arguments ?? {}, id)

      return result(id, { content: [{ type: "text", text: outcome.output }], isError: !outcome.ok })
    }

    default: {
      return failure(id, -32_601, `Method not found: ${message.method}`)
    }
  }
}
