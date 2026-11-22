import { pluginRowOf, pluginSections } from "@vex/core/plugins/catalog"
import { isComposioMcpUrl } from "@vex/core/plugins/composio"
import type { PluginRow } from "@vex/core/plugins/schema"
import { errorMessage } from "@vex/core/utils/errors"
import {
  type ComposioClient,
  ComposioMissing,
  ComposioRefused,
  ComposioUnconfigured,
} from "@vex/server/plugins/composio"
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

/** What the Plugins screen asks for when it reads rows: the text typed into its search, if any. */
export const ListPluginsInput = z.object({ search: z.string().trim().max(64).optional() })

export type ListPluginsInput = z.infer<typeof ListPluginsInput>

/** What the Plugins screen asks for when a person presses Connect. */
export const ConnectPluginInput = z.object({
  toolkit: PluginSlug,
  surface: z.enum(["desktop", "web"]).optional(),
})

export type ConnectPluginInput = z.infer<typeof ConnectPluginInput>

/**
 * Where the Connect Link sends the person back: the server page that says what happened and opens
 * Settings → Plugins. A bare `/settings/mcp` is the app's own route, so a browser landing there
 * from Composio gets the shell, not a page that can hand a desktop app back to its window.
 */
export const PLUGIN_CALLBACK_PATH = "/server-connected"

/** The name Composio's session server has in a bot's list of connected apps. */
export const COMPOSIO_SERVER_NAME = "composio"

/**
 * The SDK id the session's server is registered under. The SDK mints a fresh id per attach unless
 * one is given, and a bot's opt-in stores that id: a re-attach would leave every opt-in pointing at
 * a server that no longer exists, so the switch would show on while yielding nothing.
 */
export const COMPOSIO_SERVER_ID = "composio"

/** What `connectPlugin` answers: the hosted page to open, and the account it will create. */
export interface PluginConnectAnswer {
  redirectUrl: string
  connectedAccountId: string
}

/** What `disconnectPlugin` asks for: the toolkit whose connection should go. */
export const DisconnectPluginInput = ConnectPluginInput.pick({ toolkit: true })

export type DisconnectPluginInput = z.infer<typeof DisconnectPluginInput>

/** An MCP server as the agents SDK lists it: enough to know one is still there. */
export type HubMcpServer = { name: string; server_url: string; state?: string }

/** A stored session row, parsed before its fields are read. */
const ComposioSessionRow = z.object({
  session_id: z.string().min(1),
  mcp_url: z.string().min(1),
  server_id: z.string().nullable(),
})

type ComposioSessionRow = z.infer<typeof ComposioSessionRow>

/** The SDK id of the server serving the session, on its own: the row a bot's opt-in points at. */
const SessionServerRow = z.object({ server_id: z.string().min(1).nullable() })

/** A Connect Link attempt: the toolkit whose sign-in was started, and when. */
const ComposioLinkRow = z.object({ toolkit: z.string().min(1), created_at: z.number() })

const LinkSurface = z.object({ surface: ConnectPluginInput.shape.surface.unwrap().nullable() })

/** How long a started sign-in keeps a row saying "Waiting for sign-in" before a Connect returns. */
const LINK_WINDOW_MS = 10 * 60_000

/** How long a row set is served from memory: the rows change only when a sign-in lands. */
const ROWS_TTL_MS = 30_000

/** Connect Links one person may start a minute: each one writes a real attempt at Composio. */
const LINK_STARTS_PER_MINUTE = 5
const ENDED_CONNECTION = new Set(["EXPIRED", "INACTIVE", "REVOKED", "FAILED"])

/** Capabilities the plugins workflow uses. */
export interface HubPluginsDependencies {
  /** The user: also the Composio `user_id` every session and connection is scoped to. */
  userId: string
  sql: HubPluginsSql
  /** Null when this deployment has no `COMPOSIO_API_KEY`; no plugin exists then. */
  composio: ComposioClient | null
  origin: string
  transaction(run: () => void): void
  connectMcpServer(id: string, url: string, fetch: ComposioClient["fetchMcp"]): Promise<void>
  removeMcpServer(id: string): Promise<void>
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

  private creating: Promise<ComposioSessionRow> | null = null
  private replacing: Promise<ComposioSessionRow> | null = null
  private lastReplacementAt = 0

  /** The row set last read, so a refetching screen does not spend the project key every focus. */
  private rowsCache: { at: number; rows: PluginRow[] } | null = null
  private readingRows: Promise<PluginRow[]> | null = null

  /** When each Connect Link of the last minute started, so one person cannot loop the link endpoint. */
  private linkStarts: number[] = []
  private readonly pendingLinkStarts = new Map<PluginSlug, symbol>()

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

  /** The managed entry used for opt-in even when the runtime connection is asleep. */
  server(): { id: string; url: string } | null {
    const session = this.storedSession()

    return session?.server_id ? { id: session.server_id, url: session.mcp_url } : null
  }

  /**
   * The rows the Plugins screen lists, in section order. Empty when there is no Composio key, so
   * the screen shows exactly what it did before plugins existed. A `search` is answered by Composio
   * itself, because the catalog is far larger than the pages a screen reads: filtering the loaded
   * rows would tell a person their app is unsupported when it is only past the last page.
   */
  async rows(search?: string): Promise<PluginRow[]> {
    const needle = search?.trim() ?? ""

    if (needle) return this.readRows(needle)

    const cached = this.rowsCache

    if (cached && Date.now() - cached.at < ROWS_TTL_MS) return cached.rows

    if (this.readingRows) return this.readingRows

    const request = this.readRows()

    this.readingRows = request

    try {
      const rows = await request

      if (this.readingRows === request) this.rowsCache = { at: Date.now(), rows }

      return rows
    } finally {
      if (this.readingRows === request) this.readingRows = null
    }
  }

  /** The rows as Composio publishes them now: the session's toolkits and this person's attempts. */
  private async readRows(search?: string): Promise<PluginRow[]> {
    const composio = this.deps.composio

    if (!composio) return []

    const toolkits = await this.readCatalog(composio, search)

    await this.attachSession()
    const now = Date.now()
    const pending = new Set(
      this.deps.sql`SELECT toolkit, created_at FROM composio_links`.flatMap((row) => {
        const parsed = ComposioLinkRow.safeParse(row)

        // An abandoned attempt stops counting as under way, so the row offers Connect again.
        return parsed.success && now - parsed.data.created_at < LINK_WINDOW_MS
          ? [parsed.data.toolkit]
          : []
      }),
    )

    const rows = toolkits.map((toolkit) => {
      const state = toolkit.connected_account?.status.toUpperCase()

      return pluginRowOf({
        id: toolkit.slug,
        name: toolkit.name,
        logo: toolkit.meta?.logo ?? null,
        authSchemes: toolkit.composio_managed_auth_schemes ?? [],
        noAuth: toolkit.is_no_auth === true || toolkit.meta?.isNoAuth === true,
        enabled: toolkit.enabled !== false,
        connected: state === "ACTIVE",
        disconnected: state !== undefined && ENDED_CONNECTION.has(state),
        pending: pending.has(toolkit.slug),
      })
    })

    return pluginSections(rows).flatMap((section) => section.rows)
  }

  /** A deleted session returns 404. Only the catalog read can retry against its replacement. */
  private async readCatalog(composio: ComposioClient, search?: string) {
    const session = await this.sessionOf(composio)

    try {
      return await composio.toolkits(session.session_id, search)
    } catch (cause) {
      if (!(cause instanceof ComposioMissing)) throw cause

      const current = this.storedSession()

      if (current && current.session_id !== session.session_id) {
        return composio.toolkits(current.session_id, search)
      }

      if (!this.replacing) {
        const now = Date.now()

        if (now - this.lastReplacementAt < 60_000) throw cause

        this.lastReplacementAt = now
        this.replacing = this.replaceSession(composio, session).finally(() => {
          this.replacing = null
        })
      }

      const replacement = await this.replacing

      return composio.toolkits(replacement.session_id, search)
    }
  }

  private async replaceSession(composio: ComposioClient, old: ComposioSessionRow) {
    const attaching = this.attaching
    const pendingLinks = [...this.pendingLinkStarts]
    const session = await composio.session(this.deps.userId)

    if (session.session_id === old.session_id) {
      throw new ComposioRefused("Composio did not replace the missing session.")
    }

    const attached = await attaching?.catch(() => null)
    const oldId = attached?.server_id ?? old.server_id
    const nextId = oldId ? `composio-${crypto.randomUUID()}` : null

    if (oldId) {
      const server = this.deps.getMcpServers().servers[oldId]

      if (server && server.server_url !== old.mcp_url) {
        throw new ComposioRefused("The Composio server ID is already in use.")
      }

      await this.deps.removeMcpServer(oldId)
    }

    // A new session can see different provider accounts. Old bot grants and in-flight approvals
    // stay tied to the retired server ID rather than following the new endpoint.
    this.deps.transaction(() => {
      this.deps.sql`UPDATE composio_sessions
        SET session_id = ${session.session_id}, mcp_url = ${session.mcp.url},
            server_id = ${nextId}, created_at = ${Date.now()}
        WHERE user_id = ${this.deps.userId} AND session_id = ${old.session_id}`
      this.deps.sql`DELETE FROM composio_links`

      if (oldId) {
        this.deps.sql`DELETE FROM bot_mcp_servers WHERE server_id = ${oldId}`
        this.deps.sql`DELETE FROM bot_mcp_tools_off WHERE server_id = ${oldId}`
      }
    })

    for (const [toolkit, intent] of pendingLinks) {
      if (this.pendingLinkStarts.get(toolkit) === intent) this.pendingLinkStarts.delete(toolkit)
    }

    this.forgetRows()

    return { session_id: session.session_id, mcp_url: session.mcp.url, server_id: nextId }
  }

  /** A Connect Link for one toolkit, kept so the row can show the sign-in as started. */
  async connectLink(input: ConnectPluginInput): Promise<PluginConnectAnswer> {
    const { toolkit, surface } = ConnectPluginInput.parse(input)
    const composio = this.deps.composio

    if (!composio) throw new ComposioUnconfigured()

    this.reserveLinkStart()
    const intent = Symbol()
    const assertCurrent = () => {
      if (this.pendingLinkStarts.get(toolkit) !== intent) {
        throw new ComposioRefused("A newer sign-in request replaced this one.")
      }
    }

    this.pendingLinkStarts.set(toolkit, intent)

    try {
      const session = await this.sessionOf(composio)

      assertCurrent()

      const link = await composio.connectLink(
        session.session_id,
        toolkit,
        this.callbackUrl(toolkit, surface),
      )

      assertCurrent()

      this.deps.sql`INSERT INTO composio_links (toolkit, connected_account_id, created_at, surface)
        VALUES (${toolkit}, ${link.connected_account_id}, ${Date.now()}, ${surface ?? null})
        ON CONFLICT (toolkit) DO UPDATE SET connected_account_id = excluded.connected_account_id,
          created_at = excluded.created_at, surface = excluded.surface`

      // The attempt is a row now: the next read shows it instead of the cached set.
      this.forgetRows()

      return { redirectUrl: link.redirect_url, connectedAccountId: link.connected_account_id }
    } catch (cause) {
      assertCurrent()

      throw cause
    } finally {
      if (this.pendingLinkStarts.get(toolkit) === intent) this.pendingLinkStarts.delete(toolkit)
    }
  }

  /** Returns to the app that started this verified link and refreshes its connection state. */
  completeLink(toolkit: string, accountId: string): "desktop" | "web" {
    const [link] = this.deps.sql`DELETE FROM composio_links
      WHERE toolkit = ${toolkit} AND connected_account_id = ${accountId}
      RETURNING surface`
    const parsed = LinkSurface.safeParse(link)

    this.forgetRows()

    return parsed.data?.surface === "desktop" ? "desktop" : "web"
  }

  /** Keeps one person to a handful of Connect Links a minute, or refuses without calling Composio. */
  private reserveLinkStart(): void {
    const now = Date.now()

    this.linkStarts = this.linkStarts.filter((at) => now - at < 60_000)

    if (this.linkStarts.length >= LINK_STARTS_PER_MINUTE) {
      throw new ComposioRefused("Too many sign-ins started. Give it a minute and try again.")
    }

    this.linkStarts.push(now)
  }

  /**
   * Drops this person's connection to one toolkit. The account id never comes from the app: it is
   * read from the session, which is scoped to this user, and then confirmed against Composio's own
   * record of the account before the delete. A connection that is already gone is a finished
   * disconnect, not a failure, so a repeated call leaves the same state behind.
   */
  async disconnect(input: DisconnectPluginInput): Promise<void> {
    const { toolkit } = DisconnectPluginInput.parse(input)
    const composio = this.deps.composio

    if (!composio) throw new ComposioUnconfigured()

    const session = await this.sessionOf(composio)
    const toolkits = await composio.toolkits(session.session_id, undefined, [toolkit])
    const matches = toolkits.filter((candidate) => candidate.slug === toolkit)

    if (matches.length > 1) {
      throw new ComposioRefused(`Composio listed ${toolkit} more than once, so Vex stopped.`)
    }

    const connected = matches[0]?.connected_account

    if (connected?.status.toUpperCase() === "ACTIVE") {
      try {
        const account = await composio.connectedAccount(connected.id)

        // A session can see shared accounts. Only the actual owner can remove one.
        if (
          account.id !== connected.id ||
          account.user_id !== this.deps.userId ||
          account.toolkit.slug !== toolkit
        ) {
          throw new ComposioRefused("Vex could not confirm that this connection belongs to you.")
        }

        await composio.disconnectAccount(connected.id)
      } catch (cause) {
        if (!(cause instanceof ComposioMissing)) throw cause
      }

      this.deps.sql`DELETE FROM composio_links
        WHERE toolkit = ${toolkit} AND connected_account_id = ${connected.id}`
    }

    this.forgetRows()
  }

  /** The next read goes to Composio: the rows a screen holds no longer match the connection. */
  private forgetRows(): void {
    this.rowsCache = null
    this.readingRows = null
  }

  /**
   * The session's server, attached when a bot already holds it. A bot's tool listing goes through
   * here, so reading one never registers a person with Composio before they ask for a plugin.
   */
  async attachedFor(botServerIds: readonly string[]): Promise<ComposioSessionRow | null> {
    const serverId = this.serverId()

    return serverId !== null && botServerIds.includes(serverId) ? this.attached() : null
  }

  /**
   * The session's MCP server id, attached and known to the agents SDK, or null when plugins are
   * off. A Composio failure here is logged and swallowed: a turn without plugins is a working
   * turn, and an outage must not stall one.
   */
  async attached(): Promise<ComposioSessionRow | null> {
    try {
      return await this.attachSession()
    } catch (cause) {
      console.warn("composio plugins unavailable", {
        error: errorMessage(cause, "unknown error"),
      })

      return null
    }
  }

  private attachSession(): Promise<ComposioSessionRow | null> {
    if (this.replacing) return this.replacing.then(() => this.attachSession())

    this.attaching ??= this.attach().finally(() => {
      this.attaching = null
    })

    return this.attaching
  }

  private async attach(): Promise<ComposioSessionRow | null> {
    const composio = this.deps.composio

    if (!composio) return null

    const session = await this.sessionOf(composio)
    const servers = this.deps.getMcpServers().servers
    const known = session.server_id ? servers[session.server_id] : undefined

    if (!isComposioMcpUrl(session.mcp_url)) {
      throw new ComposioRefused("Composio's MCP endpoint is on an unexpected host.")
    }

    if (known?.server_url === session.mcp_url && known.state === "ready") return session

    const id = session.server_id ?? COMPOSIO_SERVER_ID

    if (servers[id] && servers[id].server_url !== session.mcp_url) {
      throw new ComposioRefused("The Composio server ID is already in use.")
    }

    await this.deps.connectMcpServer(id, session.mcp_url, composio.fetchMcp.bind(composio))

    this.deps
      .sql`UPDATE composio_sessions SET server_id = ${id} WHERE user_id = ${this.deps.userId}`

    return { ...session, server_id: id }
  }

  private storedSession(): ComposioSessionRow | null {
    const [row] = this.deps.sql`
      SELECT session_id, mcp_url, server_id FROM composio_sessions WHERE user_id = ${this.deps.userId}`
    const stored = row === undefined ? null : ComposioSessionRow.safeParse(row)

    return stored?.success ? stored.data : null
  }

  /** The session row, created once per user and reused for every later turn. */
  private async sessionOf(composio: ComposioClient): Promise<ComposioSessionRow> {
    if (this.replacing) return this.replacing

    const session = this.storedSession()

    if (session) return session

    this.creating ??= this.createSession(composio).finally(() => {
      this.creating = null
    })

    return this.creating
  }

  private async createSession(composio: ComposioClient): Promise<ComposioSessionRow> {
    const session = await composio.session(this.deps.userId)

    this.deps.sql`INSERT INTO composio_sessions (user_id, session_id, mcp_url, created_at)
      VALUES (${this.deps.userId}, ${session.session_id}, ${session.mcp.url},
        ${Date.now()}) ON CONFLICT (user_id) DO NOTHING`

    return (
      this.storedSession() ?? {
        session_id: session.session_id,
        mcp_url: session.mcp.url,
        server_id: null,
      }
    )
  }

  /** Where Composio sends the person back, carrying the starting surface if the client sent it. */
  private callbackUrl(toolkit: string, surface: ConnectPluginInput["surface"]): string {
    const url = new URL(PLUGIN_CALLBACK_PATH, this.deps.origin)

    url.searchParams.set("plugin", toolkit)

    if (surface) url.searchParams.set("surface", surface)

    return url.toString()
  }
}
