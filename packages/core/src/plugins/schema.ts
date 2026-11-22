import type { ToolDef } from "@vex/core/tools/schema"
import { z } from "zod"

/**
 * What Composio and the Plugins screen exchange. Composio is external input: every payload is
 * parsed here before the app reads a field, and unknown extra keys are dropped by zod.
 */

/** The toolkit slug Vex accepts in a Connect Link or Plugins return path. */
export const PluginSlug = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Use a Composio toolkit slug")

export type PluginSlug = z.infer<typeof PluginSlug>

/** The app a bot asks the user to connect. */
export const ConnectAppInput = z.object({ toolkit: PluginSlug })

/** An app connection request stays bound to the managed server this turn can use. */
export const ConnectAppCardInput = ConnectAppInput.extend({ serverId: z.string().min(1) })

/** A connection card stays open until the app is ready and the bot can use it. */
export type ConnectAppBlock = "connection_required" | "access_changed"

/** Pauses a chat while its user connects an app through Plugins. */
export const CONNECT_APP: ToolDef = {
  name: "connect_app",
  description:
    "Ask the user to connect an app for this chat when the managed Composio tool search says it needs sign-in. Use the exact toolkit slug from the search. Wait for this card before trying that app's tools.",
  inputSchema: {
    type: "object",
    properties: { toolkit: { type: "string", description: "The toolkit slug from Composio." } },
    required: ["toolkit"],
    additionalProperties: false,
  },
  effect: "read",
  actionClass: "questions",
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/** The connected account a session reports for a toolkit, when the user already connected one. */
export const ComposioConnectedAccount = z.object({
  id: z.string().min(1),
  user_id: z.string().optional(),
  /** `ACTIVE` once the user finished the Connect Link; `INITIATED` while it waits. */
  status: z.string().min(1),
  auth_config: z.object({ id: z.string(), auth_scheme: z.string().optional() }).nullish(),
})

export type ComposioConnectedAccount = z.infer<typeof ComposioConnectedAccount>

/** A toolkit as one session lists it (`GET …/tool_router/session/{id}/toolkits`). */
export const ComposioSessionToolkit = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  /** False when the session's filters leave this toolkit out of the agent's reach. */
  enabled: z.boolean().optional(),
  is_no_auth: z.boolean().optional(),
  composio_managed_auth_schemes: z.array(z.string()).optional(),
  meta: z
    .object({
      logo: z.string().nullish(),
      description: z.string().nullish(),
      isNoAuth: z.boolean().nullish(),
    })
    .nullish(),
  connected_account: ComposioConnectedAccount.nullish(),
})

export type ComposioSessionToolkit = z.infer<typeof ComposioSessionToolkit>

/** One page of a session's toolkits, with the connection state each one is in. */
export const ComposioSessionToolkitsPage = z.object({
  items: z.array(ComposioSessionToolkit),
  next_cursor: z.string().nullish(),
  total_items: z.number().optional(),
})

export type ComposioSessionToolkitsPage = z.infer<typeof ComposioSessionToolkitsPage>

/**
 * A session: the per-user context Composio scopes connections and tool calls to, and the MCP
 * endpoint that serves its meta tools. The headers are ours to add: the raw API returns the URL
 * only, and the SDK fills in `x-api-key` from the key it was built with (see docs/plugins.md).
 */
export const ComposioSession = z.object({
  session_id: z.string().min(1),
  mcp: z.object({ type: z.literal("http"), url: z.url() }),
})

export type ComposioSession = z.infer<typeof ComposioSession>

/**
 * A Connect Link: the hosted page where a person signs in or pastes a key for one toolkit. The
 * renderer opens this URL, so Composio's answer is held to Composio's own https hosts: a `data:`,
 * `file:` or `javascript:` URL from a hostile response would otherwise run in the app window.
 */
export const ComposioConnectLink = z.object({
  link_token: z.string().min(1),
  redirect_url: z.url({ protocol: /^https$/, hostname: /(^|\.)composio\.(dev|ai)$/ }),
  connected_account_id: z.string().min(1),
})

export type ComposioConnectLink = z.infer<typeof ComposioConnectLink>

/** What a plugin row offers, in the words it then shows. */
export const PluginState = z.enum([
  /** A connected account is active: the app's tools run. */
  "connected",
  /** No account is needed for this app. */
  "ready",
  /** A Connect Link can be made. */
  "connectable",
  /** A Connect Link was made and the person has not finished it. */
  "sign-in-started",
  /** Composio publishes no way to connect it, so the row says so instead of offering a control. */
  "unavailable",
])

export type PluginState = z.infer<typeof PluginState>

/** One app row on the Plugins screen. `group` is the section id it lands in. */
export const PluginRow = z.object({
  /** The toolkit slug: also the key a Connect Link and a stored attempt use. */
  id: z.string().min(1),
  label: z.string().min(1),
  group: z.enum(["subscription", "coding-plan", "api-key", "custom"]),
  state: PluginState,
  /** A connectable row whose previous account connection ended. */
  reconnect: z.boolean().optional(),
  /** What the row promises in one line: what connecting it takes, or why it cannot be. */
  hint: z.string().min(1),
  /** The toolkit's logo, when Composio publishes one as an absolute URL. */
  logo: z.url().nullable(),
})

export type PluginRow = z.infer<typeof PluginRow>

/** The sections a plugin row lands in, named as the provider catalog names them. */
export type PluginGroup = PluginRow["group"]
