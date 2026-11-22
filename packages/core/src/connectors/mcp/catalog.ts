import { mcpToolKey } from "@vex/core/connectors/mcp/schema"
import type { ToolDef, ToolEffect, ToolOrigin } from "@vex/core/tools/schema"
import { isObject } from "@vex/core/utils/guards"

/** The slice of an MCP `Tool` this module reads (agents SDK `getMcpServers().tools`). */
export interface McpToolListing {
  serverId: string
  name: string
  description?: string | undefined
  inputSchema: unknown
  annotations?:
    | { readOnlyHint?: boolean | undefined; destructiveHint?: boolean | undefined }
    | undefined
  callRouter?: "executor" | undefined
}

/** Leading verbs that name a tool which only reads: `get_issue`, `listFiles`, `search-docs`. */
const READ_VERBS = new Set([
  "get",
  "list",
  "search",
  "read",
  "fetch",
  "find",
  "query",
  "describe",
  "show",
  "view",
  "lookup",
  "count",
  "retrieve",
  "browse",
  "inspect",
])

/**
 * Words that make a tool a change wherever they appear in its name (`get_or_create_user`). Verbs
 * that are mostly nouns in read tools (`get_order`, `retrieve_block`) are left out.
 */
const WRITE_WORDS = new Set([
  "create",
  "update",
  "delete",
  "send",
  "post",
  "put",
  "set",
  "write",
  "remove",
  "run",
  "execute",
  "exec",
  "add",
  "edit",
  "modify",
  "patch",
  "insert",
  "upsert",
  "save",
  "submit",
  "publish",
  "upload",
  "import",
  "move",
  "rename",
  "archive",
  "trash",
  "merge",
  "close",
  "cancel",
  "approve",
  "reject",
  "assign",
  "invite",
  "share",
  "pay",
  "buy",
  "sell",
  "stop",
  "trigger",
  "invoke",
  "deploy",
  "install",
  "enable",
  "disable",
  "toggle",
  "mark",
  "reply",
  "react",
  "like",
  "star",
  "follow",
  "subscribe",
  "unsubscribe",
  "sync",
  "reset",
  "revoke",
  "grant",
  "clear",
  "purge",
  "drop",
  "kill",
  "apply",
  "commit",
  "push",
  "replace",
  "restore",
  "make",
  "generate",
  "notify",
  "forward",
  "ban",
  "mute",
  "lock",
  "unlock",
])

/** A tool name's words, lowercased: split on `_`, `-`, `.`, spaces and camelCase humps. */
export function toolNameWords(name: string): string[] {
  return name
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * A conservative guess at whether an unannotated MCP tool only reads, from its name: the first
 * word (after the server's own name, when the tool repeats it) is a read verb, and no word is a
 * change (`look_up` counts as `lookup`). Anything unsure is a change.
 */
export function guessesReadOnly(toolName: string, serverName = ""): boolean {
  // "GitHub" prefixes tools as `github_…` as often as `git_hub_…`.
  const server = new Set([...toolNameWords(serverName), toolNameWords(serverName).join("")])
  const words = toolNameWords(toolName)
  const start = words[0] !== undefined && server.has(words[0]) ? 1 : 0
  const first = words[start] === "look" && words[start + 1] === "up" ? "lookup" : words[start]

  if (first === undefined || !READ_VERBS.has(first)) return false

  return !words.some((word) => WRITE_WORDS.has(word))
}

/**
 * MCP hints → our effect. An explicit hint always wins; a tool with neither hint is read-only
 * only when its name says so (`guessesReadOnly`), else it may change things.
 */
export function effectOf(
  annotations: McpToolListing["annotations"],
  toolName = "",
  serverName = "",
): ToolEffect {
  if (annotations?.readOnlyHint) return "read"

  if (annotations?.destructiveHint) return "destructive"

  const unhinted =
    annotations?.readOnlyHint === undefined && annotations?.destructiveHint === undefined

  if (unhinted && guessesReadOnly(toolName, serverName)) return "read"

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
    const origin: ToolOrigin = { kind: "mcp", serverId: listing.serverId, toolName: listing.name }

    if (listing.callRouter) origin.callRouter = listing.callRouter

    defs.push({
      name,
      description: listing.description ?? `${listing.name} on ${serverName}`,
      inputSchema: isObject(listing.inputSchema) ? listing.inputSchema : { type: "object" },
      effect: effectOf(listing.annotations, listing.name, serverName),
      actionClass: `mcp:${serverName}`,
      origin,
    })
  }

  return defs
}
