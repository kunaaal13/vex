import { z } from "zod"

import { BotId } from "../../bots/schema"
import { nativeConnectorOf } from "../native/catalog"

/** One MCP tool on one of the user's servers, as `Bot.toolsOff` lists it. */
export const mcpToolKey = (serverId: string, toolName: string) => `${serverId}/${toolName}`

export const ComposioConnectKey = z
  .string()
  .trim()
  .max(4000)
  .regex(/^ck_[!-~]+$/, "Enter a Composio Connect key that starts with ck_")

/** Credential failure messages Vex can return without including provider details. */
export const McpCredentialErrorMessage = z.enum({
  bearer: "The MCP server could not connect with this bearer token.",
  composio: "Could not connect with this Composio Connect key.",
})

/** Remote MCP endpoints and sign-in pages use HTTPS without a URL username or password. */
export function isRemoteMcpUrl(value: string): boolean {
  const url = URL.parse(value)

  return url?.protocol === "https:" && !url.username && !url.password
}

/** A remote MCP server to connect, once per user; bots then opt in per server. */
export const ConnectMcpServerInput = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "Use 1–32 lowercase letters, digits or dashes"),
  url: z
    .string()
    .refine(
      (url) => isRemoteMcpUrl(url) || nativeConnectorOf(url) !== null,
      "Enter an HTTPS connector URL without a username or password.",
    ),
  /** Optional static bearer token for servers without OAuth. */
  bearerToken: z.string().trim().min(1).max(4000).optional(),
  composioConnectKey: ComposioConnectKey.optional(),
})

export type ConnectMcpServerInput = z.infer<typeof ConnectMcpServerInput>

const ExecutorAction = z.strictObject({
  path: z.string().regex(/^tools(?:\.[a-zA-Z0-9_-]+){2,}$/),
  input: z.json().optional(),
})

/** Executor's direct call names each action and its inputs. */
export const ExecutorMcpCall = z.strictObject({
  calls: z.union([ExecutorAction, z.array(ExecutorAction).min(1)]),
})

export const DisconnectMcpServerInput = z.object({ serverId: z.string().min(1) })

export type DisconnectMcpServerInput = z.infer<typeof DisconnectMcpServerInput>

export const McpServerSummary = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  /** The SDK's connection state: `authenticating`, `connecting`, `ready`, `failed`, … */
  state: z.string(),
  /** Set while the server waits for the user to sign in. */
  authUrl: z.string().nullable(),
  error: z.string().nullable(),
  toolCount: z.int().nonnegative(),
  /** The server's tools, for per-bot switches. */
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
  /**
   * True for the server Vex registers for this person's plugin session. A bot may opt in to it like
   * any server; it is not a connection the person made, so the connection list never offers it.
   */
  plugin: z.boolean(),
})

export type McpServerSummary = z.infer<typeof McpServerSummary>

export const SetBotServersInput = z.object({
  botId: BotId,
  serverIds: z.array(z.string().min(1)).max(50),
})

export type SetBotServersInput = z.infer<typeof SetBotServersInput>
/**
 * Skills a featured server's vendor publishes on GitHub, pinned to the commit they were read at.
 * They are added to the user's library the first time that server connects.
 */
export const McpDirectorySkills = z.object({
  owner: z.string(),
  repo: z.string(),
  /** The full commit SHA the skills were reviewed at. */
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  /** The folder the skills sit under, so copies elsewhere in the repo are not picked up. */
  path: z.string(),
  /** Skill names (their SKILL.md `name`) to install from that folder. */
  names: z.array(z.string()).min(1),
})

export type McpDirectorySkills = z.infer<typeof McpDirectorySkills>

/** A remote MCP server the user can connect from the directory instead of typing its URL. */
export const McpDirectoryEntry = z.object({
  /** Also the connection name: lowercase letters, digits and dashes, like `ConnectMcpServerInput.name`. */
  id: z.string(),
  title: z.string(),
  description: z.string(),
  url: z.url(),
  /** Who runs it: a vendor for featured entries, the registry name for search results. */
  publisher: z.string(),
  /** `oauth`: sign in on connect. `none`: open. `token`: paste a token in the custom form. */
  auth: z.enum(["oauth", "none", "token"]),
  /** For `token` servers: where the user gets one. */
  tokenHint: z.string().optional(),
  /** The directory shelf a featured server sits on; registry results have none. */
  category: z
    .enum([
      "popular",
      "google",
      "developer",
      "productivity",
      "notes",
      "meetings",
      "research",
      "cloudflare",
    ])
    .optional(),
  /** Vendor skills installed with this server; registry results have none. */
  skills: McpDirectorySkills.optional(),
})

export type McpDirectoryEntry = z.infer<typeof McpDirectoryEntry>

export const SearchMcpDirectoryInput = z.object({ query: z.string().trim().min(2).max(60) })

export type SearchMcpDirectoryInput = z.infer<typeof SearchMcpDirectoryInput>

/** Switch one MCP tool on or off for one bot. */
export const SetBotToolInput = z.object({
  botId: BotId,
  serverId: z.string().min(1),
  toolName: z.string().min(1).max(200),
  enabled: z.boolean(),
})

export type SetBotToolInput = z.infer<typeof SetBotToolInput>
