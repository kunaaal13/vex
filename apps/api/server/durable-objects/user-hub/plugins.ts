import { pluginRowOf, pluginSections } from "@vex/core/plugins/catalog"
import type { PluginRow } from "@vex/core/plugins/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { type ComposioClient, ComposioUnconfigured } from "@vex/server/plugins/composio"
import type { AddMcpServerOptions } from "agents"
import { z } from "zod"

/**
 * One SQL statement's rows. The hub's tagged template fits this; a test passes a plain function.
 * Rows are storage input, so the ones this file reads are parsed before a field is used.
 */
export type HubPluginsSql = (
  strings: TemplateStringsArray,
  ...values: (string | number | boolean | null)[]
) => Record<string, unknown>[]

/** The toolkit slug a Connect Link names: Composio's own alphabet, before it is put in a URL. */
export const PluginSlug = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Use a Composio toolkit slug")

export type PluginSlug = z.infer<typeof PluginSlug>

/** What the Plugins screen asks for when a person presses Connect. */
export const ConnectPluginInput = z.object({ toolkit: PluginSlug })

export type ConnectPluginInput = z.infer<typeof ConnectPluginInput>

/** Where the Connect Link sends the person back: the Plugins screen they started on. */
export const PLUGIN_CALLBACK_PATH = "/settings/mcp"

/** The name Composio's session server has in a bot's list of connected apps. */
export const COMPOSIO_SERVER_NAME = "composio"

/** What `connectPlugin` answers: the hosted page to open, and the account it will create. */
export interface PluginConnectAnswer {
  redirectUrl: string
  connectedAccountId: string
}

/** An MCP server as the agents SDK lists it: enough to know one is still there. */
export type HubMcpServer = { name: string; server_url: string }

/** A stored session row, parsed before its fields are read. */
const ComposioSessionRow = z.object({
  session_id: z.string().min(1),
  mcp_url: z.string().min(1),
  server_id: z.string().nullable(),
})

type ComposioSessionRow = z.infer<typeof ComposioSessionRow>

/** The SDK id of the server serving the session, on its own: the row a bot's opt-in points at. */
const SessionServerRow = z.object({ server_id: z.string().min(1).nullable() })

/** A Connect Link attempt: the toolkit whose sign-in was started. */
const ComposioLinkRow = z.object({ toolkit: z.string().min(1) })

/** Capabilities the plugins workflow uses. */
export interface HubPluginsDependencies {
  /** The user: also the Composio `user_id` every session and connection is scoped to. */
  userId: string
  sql: HubPluginsSql
  /** Null when this deployment has no `COMPOSIO_API_KEY`; no plugin exists then. */
  composio: ComposioClient | null
  origin: string
  addMcpServer(name: string, url: string, options: AddMcpServerOptions): Promise<{ id: string }>
  getMcpServers(): { servers: Record<string, HubMcpServer> }
}

/**
 * Composio plugins for one user: one session kept across turns, the Connect Links that fill it,
 * and the MCP server that turns the session into tools. The session's MCP endpoint is registered
 * like any other MCP server, so a plugin call goes through the permission gate and tool dispatch
 * with no path of its own, and whatever Composio's tools report is untrusted output.
 */
export class HubPlugins {
  /** The session being created or attached now, so concurrent turns share one call. */
  private attaching: Promise<ComposioSessionRow | null> | null = null

  constructor(private readonly deps: HubPluginsDependencies) {}

  /** True when this deployment can offer plugins at all. */
  get configured(): boolean {
    return this.deps.composio !== null
  }

  /**
   * The agents SDK's id for the server serving this user's plugin session, or null before one is
   * attached. The id is what names the server: a person's own server may carry any name, including
   * this one, so only the stored id says which row Vex registered.
   */
  serverId(): string | null {
    const [row] = this.deps.sql`
      SELECT server_id FROM composio_sessions WHERE user_id = ${this.deps.userId}`
    const stored = row === undefined ? null : SessionServerRow.safeParse(row)

    return stored?.success ? (stored.data.server_id ?? null) : null
  }

  /**
   * The rows the Plugins screen lists, in section order. Empty when there is no Composio key, so
   * the screen shows exactly what it did before plugins existed.
   */
  async rows(): Promise<PluginRow[]> {
    const session = await this.attached()

    if (!session || !this.deps.composio) return []

    const toolkits = await this.deps.composio.toolkits(session.session_id)
    const pending = new Set(
      this.deps.sql`SELECT toolkit FROM composio_links`.flatMap((row) => {
        const parsed = ComposioLinkRow.safeParse(row)

        return parsed.success ? [parsed.data.toolkit] : []
      }),
    )

    const rows = toolkits.map((toolkit) =>
      pluginRowOf({
        id: toolkit.slug,
        name: toolkit.name,
        logo: toolkit.meta?.logo ?? null,
        authSchemes: toolkit.composio_managed_auth_schemes ?? [],
        noAuth: toolkit.is_no_auth === true || toolkit.meta?.isNoAuth === true,
        enabled: toolkit.enabled !== false,
        connected: toolkit.connected_account?.status.toUpperCase() === "ACTIVE",
        pending: pending.has(toolkit.slug),
      }),
    )

    return pluginSections(rows).flatMap((section) => section.rows)
  }

  /** A Connect Link for one toolkit, kept so the row can show the sign-in as started. */
  async connectLink(input: ConnectPluginInput): Promise<PluginConnectAnswer> {
    const { toolkit } = ConnectPluginInput.parse(input)
    const composio = this.deps.composio

    if (!composio) throw new ComposioUnconfigured()

    const session = await this.sessionOf(composio)
    const link = await composio.connectLink(session.session_id, toolkit, this.callbackUrl())

    this.deps.sql`INSERT INTO composio_links (toolkit, connected_account_id, created_at)
      VALUES (${toolkit}, ${link.connected_account_id}, ${Date.now()})
      ON CONFLICT (toolkit) DO UPDATE SET connected_account_id = excluded.connected_account_id,
        created_at = excluded.created_at`

    return { redirectUrl: link.redirect_url, connectedAccountId: link.connected_account_id }
  }

  /**
   * The session's MCP server id, attached and known to the agents SDK, or null when plugins are
   * off. A Composio failure here is logged and swallowed: a turn without plugins is a working
   * turn, and an outage must not stall one.
   */
  async attached(): Promise<ComposioSessionRow | null> {
    this.attaching ??= this.attach().finally(() => {
      this.attaching = null
    })

    return this.attaching
  }

  private async attach(): Promise<ComposioSessionRow | null> {
    const composio = this.deps.composio

    if (!composio) return null

    try {
      const session = await this.sessionOf(composio)

      if (session.server_id && this.deps.getMcpServers().servers[session.server_id]) {
        return session
      }

      const { id } = await this.deps.addMcpServer(
        COMPOSIO_SERVER_NAME,
        session.mcp_url,
        this.mcpOptions(composio),
      )

      this.deps
        .sql`UPDATE composio_sessions SET server_id = ${id} WHERE user_id = ${this.deps.userId}`

      return { ...session, server_id: id }
    } catch (cause) {
      console.warn("composio plugins unavailable", {
        error: errorMessage(cause, "unknown error"),
      })

      return null
    }
  }

  /** The session row, created once per user and reused for every later turn. */
  private async sessionOf(composio: ComposioClient): Promise<ComposioSessionRow> {
    const [row] = this.deps.sql`
      SELECT session_id, mcp_url, server_id FROM composio_sessions WHERE user_id = ${this.deps.userId}`
    const stored = row === undefined ? null : ComposioSessionRow.safeParse(row)

    if (stored?.success) return stored.data

    const session = await composio.session(this.deps.userId)

    this.deps.sql`INSERT INTO composio_sessions (user_id, session_id, mcp_url, created_at)
      VALUES (${this.deps.userId}, ${session.session_id}, ${session.mcp.url},
        ${Date.now()}) ON CONFLICT (user_id) DO NOTHING`

    const [saved] = this.deps.sql`SELECT session_id, mcp_url, server_id FROM composio_sessions
      WHERE user_id = ${this.deps.userId}`
    const reread = saved === undefined ? null : ComposioSessionRow.safeParse(saved)

    return (
      (reread?.success ? reread.data : null) ?? {
        session_id: session.session_id,
        mcp_url: session.mcp.url,
        server_id: null,
      }
    )
  }

  /** How the SDK reaches the session's MCP endpoint: Composio's key, on Composio's own origin. */
  private mcpOptions(composio: ComposioClient): AddMcpServerOptions {
    return { transport: { headers: composio.mcpHeaders() } }
  }

  private callbackUrl(): string {
    return new URL(PLUGIN_CALLBACK_PATH, this.deps.origin).toString()
  }
}
