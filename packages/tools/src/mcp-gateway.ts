import type { ToolDef } from "@kriyabot/protocol/tool-catalog"
import { hasKey, isObject, isString } from "@kriyabot/shared/guards"

/** What the gateway needs from the turn it serves; the BotAgent supplies both. */
export interface GatewayTurn {
  tools: readonly ToolDef[]
  callTool: (name: string, args: unknown) => Promise<{ ok: boolean; output: string }>
}

type JsonRpcId = string | number | null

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
    hasKey(message, "id") && (isString(message.id) || typeof message.id === "number")
      ? message.id
      : null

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

      const outcome = await turn.callTool(params.name, params.arguments ?? {})

      return result(id, { content: [{ type: "text", text: outcome.output }], isError: !outcome.ok })
    }

    default: {
      return failure(id, -32_601, `Method not found: ${message.method}`)
    }
  }
}
