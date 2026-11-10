import { mcpToolKey } from "@kriyabot/protocol/hub-socket"
import type { ToolDef, ToolEffect } from "@kriyabot/protocol/tool-catalog"
import { isObject } from "@kriyabot/shared/guards"

/** The slice of an MCP `Tool` this module reads (agents SDK `getMcpServers().tools`). */
export interface McpToolListing {
  serverId: string
  name: string
  description?: string | undefined
  inputSchema: unknown
  annotations?:
    | { readOnlyHint?: boolean | undefined; destructiveHint?: boolean | undefined }
    | undefined
}

/** MCP hints → our effect. No hint means the tool may change things. */
export function effectOf(annotations: McpToolListing["annotations"]): ToolEffect {
  if (annotations?.readOnlyHint) return "read"

  if (annotations?.destructiveHint) return "destructive"

  return "write"
}

/** `server__tool`, squeezed into the `[\w-]{1,64}` names every model API accepts. */
export function modelToolName(serverName: string, toolName: string): string {
  return `${serverName}__${toolName}`.replaceAll(/[^\w-]/g, "_").slice(0, 64)
}

/** `server__tool_name` → "tool name (server)": readable, and still says where the tool lives. */
export function toolLabel(name: string): string {
  const [server, tool] = name.includes("__") ? name.split("__", 2) : [null, name]

  const readable = (tool ?? name).replaceAll("_", " ")

  return server ? `${readable} · ${server}` : readable
}

/**
 * The tool rows a bot sees from its allowed MCP servers. Pure: `serverNames` maps the SDK's
 * server ids to their user-given names. Tools in `toolsOff` (`mcpToolKey`) are left out. Later
 * duplicates of a model name are dropped.
 */
export function mcpToolDefs(
  listings: readonly McpToolListing[],
  serverNames: ReadonlyMap<string, string>,
  allowedServerIds: ReadonlySet<string>,
  toolsOff: ReadonlySet<string> = new Set(),
): ToolDef[] {
  const seen = new Set<string>()

  const defs: ToolDef[] = []

  for (const listing of listings) {
    const serverName = serverNames.get(listing.serverId)

    if (!serverName || !allowedServerIds.has(listing.serverId)) continue

    if (toolsOff.has(mcpToolKey(listing.serverId, listing.name))) continue

    const name = modelToolName(serverName, listing.name)

    if (seen.has(name)) continue

    seen.add(name)
    defs.push({
      name,
      description: listing.description ?? `${listing.name} on ${serverName}`,
      inputSchema: isObject(listing.inputSchema) ? listing.inputSchema : { type: "object" },
      effect: effectOf(listing.annotations),
      actionClass: `mcp:${serverName}`,
      origin: { kind: "mcp", serverId: listing.serverId, toolName: listing.name },
    })
  }

  return defs
}
