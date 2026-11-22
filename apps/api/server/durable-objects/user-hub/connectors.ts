import { type McpToolListing, mcpToolDefs } from "@vex/core/connectors/mcp/catalog"
import {
  COMPOSIO_CONNECT_NAME,
  COMPOSIO_CONNECT_URL,
  EXECUTOR_MCP_URL,
  FEATURED_MCP_SERVERS,
  MCP_REGISTRY_URL,
  registryEntries,
  TREG_MCP_URL,
} from "@vex/core/connectors/mcp/directory"
import {
  authorizationUrl,
  callbackOwnerKey,
  FIXED_CLIENT_CALLBACK_PATH,
  ISSUER_SETUP,
  type OAuthClientCredentials,
  OAuthClientIssuer,
  parseSignInState,
  REFRESH_MARGIN_MS,
  SIGN_IN_WINDOW_MS,
} from "@vex/core/connectors/mcp/oauth-clients"
import { mcpResultText, type ToolResultText } from "@vex/core/connectors/mcp/results"
import type {
  ConnectMcpServerInput,
  DisconnectMcpServerInput,
  SearchMcpDirectoryInput,
  SetBotServersInput,
  SetBotToolInput,
} from "@vex/core/connectors/mcp/schema"
import {
  ComposioConnectKey,
  ExecutorMcpCall,
  isRemoteMcpUrl,
  type McpDirectoryEntry,
  type McpDirectorySkills,
  type McpServerSummary,
  mcpToolKey,
} from "@vex/core/connectors/mcp/schema"
import {
  NATIVE_CONNECTORS,
  NativeConnectorId,
  nativeConnectorOf,
  nativeUrl,
} from "@vex/core/connectors/native/catalog"
import { type Skill } from "@vex/core/skills/schema"
import type { FoundSkill } from "@vex/core/skills/skill-bundle"
import type { ToolDef } from "@vex/core/tools/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isNonEmptyString, isObject, isUndefined } from "@vex/core/utils/guards"
import { JsonValue } from "@vex/core/utils/json"
import {
  exchangeCode,
  GrantRefusedError,
  GrantTokens,
  pkceChallenge,
  randomToken,
  refreshGrant,
} from "@vex/server/connectors/mcp/fixed-grants"
import { SealedMcpOAuthProvider } from "@vex/server/connectors/mcp/oauth-provider"
import { runNativeTool } from "@vex/server/connectors/native/tools"
import type { BrowserSiteRow } from "@vex/server/database/user-hub"
import { fetchSkillBundle } from "@vex/server/skills/skill-fetch"
import { openWithAny, seal } from "@vex/server/vault/sealing"
import { type Agent, type AgentMcpOAuthProvider } from "agents"

import { agentMcpOAuthProvider } from "./mcp-oauth-provider"

/** One connected server, remote or native, as the hub reports it. */
interface ConnectorServer {
  name: string
  url: string
  state: string
  authUrl: string | null
  error: string | null
}

const PLUGIN_META_TOOLS = new Set([
  "COMPOSIO_SEARCH_TOOLS",
  "COMPOSIO_GET_TOOL_SCHEMAS",
  "COMPOSIO_EXECUTE_TOOL",
  "COMPOSIO_MULTI_EXECUTE_TOOL",
])

const TREG_CATALOG_TOOLS = new Set([
  "catalog_search",
  "catalog_get",
  "balance",
  "catalog_call_read",
])
const COMPOSIO_CONNECT_ORIGIN = new URL(COMPOSIO_CONNECT_URL).origin

function isPersonalComposio(url: string): boolean {
  return URL.parse(url)?.origin === COMPOSIO_CONNECT_ORIGIN
}

// The SDK restores a credential provider from callback_url. A URN cannot match an HTTP callback.
const BEARER_RESTORE_MARKER = "urn:vex:mcp:bearer"
const SDK_BEARER_HEADER = "$.transport.requestInit.headers.Authorization"
const COMPOSIO_KEY_SERVER_ID = "composio-connect-consumer-key"
const COMPOSIO_KEY_ERROR = "Could not connect with this Composio Connect key."

const EXECUTOR_ORIGIN = new URL(EXECUTOR_MCP_URL).origin
const EXECUTOR_TOOLS = new Set(["skills", "search", "describe", "call"])

function isHostedExecutor(url: string): boolean {
  return URL.parse(url)?.origin === EXECUTOR_ORIGIN
}

const TREG_ORIGIN = new URL(TREG_MCP_URL).origin

function isTregCatalog(url: string): boolean {
  return URL.parse(url)?.origin === TREG_ORIGIN
}

/** Only expose meta tools whose app actions can be checked by the permission gate. */
function canUsePluginTool(name: string): boolean {
  const rawName = name.toUpperCase()

  return !rawName.startsWith("COMPOSIO_") || PLUGIN_META_TOOLS.has(rawName)
}

/** Capabilities used by the connectors workflows. */
export interface HubConnectorsDependencies {
  name: string
  sql: Agent<Env>["sql"]
  storage: DurableObjectStorage
  env: Pick<Env, "VEX_ORIGIN" | "OAUTH_KV"> & {
    GOOGLE_AGENT_CLIENT_ID?: string
    GOOGLE_AGENT_CLIENT_SECRET?: string
  }
  mcp: Pick<
    Agent<Env>["mcp"],
    | "waitForConnections"
    | "callTool"
    | "registerServer"
    | "connectToServer"
    | "discoverIfConnected"
    | "mcpConnections"
  >
  attachWithFetch(
    id: string,
    url: string,
    request: (url: string | URL, init?: RequestInit) => Promise<Response>,
  ): Promise<boolean>
  addMcpServer: Agent<Env>["addMcpServer"]
  removeMcpServer: Agent<Env>["removeMcpServer"]
  getMcpServers: Agent<Env>["getMcpServers"]
  listSkills(): Skill[]
  storeInstalledSkill(skill: FoundSkill, source: string, version: string, global: boolean): string
  key(): Promise<CryptoKey>
  openingKeys(): Promise<CryptoKey[]>
  /** The agents SDK id of the plugin session's server, or null when the person has no session. */
  pluginServerId(): string | null
  pluginsConfigured?(): boolean
  /** A local test seam for native dispatch; production uses the provider-backed implementation. */
  runNativeTool?: typeof runNativeTool
}

interface PreparedNativeGrant {
  accessToken: string
  ciphertext: ArrayBuffer
  iv: ArrayBuffer
}

type NativeGrantPreparation = PreparedNativeGrant | { stale: true } | undefined

/** Owns this user's connectors workflows and their local state. */
export class HubConnectors {
  private readonly skillsChecked = new Set<string>()
  private readonly changingNames = new Set<string>()
  private attachingComposioKey: Promise<boolean> | undefined
  private composioKeyFailed = false

  constructor(private readonly deps: HubConnectorsDependencies) {}

  /** Connects a remote MCP server or continues its pending sign-in without changing its ID. */
  async connectMcpServer(input: ConnectMcpServerInput): Promise<McpServerSummary> {
    const { name, url } = input
    const native = nativeConnectorOf(url)
    const existing = Object.values(this.connectorState().servers).find(
      (server) => server.name === name,
    )
    const pendingSignIn =
      existing?.state === "authenticating" &&
      existing.url === new URL(url).href &&
      !input.bearerToken &&
      !input.composioConnectKey

    if ((!native && this.changingNames.has(name)) || (existing && !pendingSignIn)) {
      throw new Error(`A server named ${name} is already connected`)
    }

    if (native) {
      throw new Error("Connect Gmail or Google Calendar from Apps in Settings → Plugins.")
    }

    this.changingNames.add(name)

    try {
      const id = await this.addRemote(input)
      const summary = this.listMcpServers().find((server) => server.id === id)

      if (!summary) throw new Error("The server did not register")

      if (summary.authUrl && !isRemoteMcpUrl(summary.authUrl)) {
        throw new Error("The MCP sign-in URL must use HTTPS without a username or password.")
      }

      return summary
    } finally {
      this.changingNames.delete(name)
    }
  }

  /** Adds a remote MCP server through the agents SDK; returns its id. */
  private async addRemote(input: ConnectMcpServerInput): Promise<string> {
    if (input.composioConnectKey) {
      if (
        input.name !== COMPOSIO_CONNECT_NAME ||
        new URL(input.url).href !== COMPOSIO_CONNECT_URL ||
        input.bearerToken
      ) {
        throw new Error("Use this key only for Composio Connect.")
      }

      const provider = this.composioKeyProvider()

      await provider.saveTokens({ access_token: input.composioConnectKey, token_type: "Bearer" })

      if (await this.attachComposioKey()) return COMPOSIO_KEY_SERVER_ID

      await provider.invalidateCredentials("all")

      throw new Error(COMPOSIO_KEY_ERROR)
    }

    if (input.bearerToken) {
      return this.addBearerServer(input.name, new URL(input.url), input.bearerToken)
    }

    const { id } = await this.deps.addMcpServer(input.name, input.url, {
      callbackHost: this.deps.env.VEX_ORIGIN,
    })

    return id
  }

  private bearerProvider(): SealedMcpOAuthProvider {
    return new SealedMcpOAuthProvider(this.deps.storage, this.deps.name, BEARER_RESTORE_MARKER, {
      bearerOnly: true,
      keys: () => this.deps.openingKeys(),
    })
  }

  private composioKeyProvider(): SealedMcpOAuthProvider {
    const provider = this.bearerProvider()

    provider.serverId = COMPOSIO_KEY_SERVER_ID

    return provider
  }

  /** The sealed slot is the durable record. The SDK holds only the live connection. */
  composioKeyServer(): ConnectorServer | undefined {
    if (!this.composioKeyProvider().hasStoredTokens()) return undefined

    const connection = this.deps.mcp.mcpConnections[COMPOSIO_KEY_SERVER_ID]

    return {
      name: COMPOSIO_CONNECT_NAME,
      url: COMPOSIO_CONNECT_URL,
      state: connection?.connectionState ?? (this.composioKeyFailed ? "failed" : "connecting"),
      authUrl: null,
      error: this.composioKeyFailed ? COMPOSIO_KEY_ERROR : null,
    }
  }

  /** Remakes the exact-URL transport when settings or an opted-in bot needs it after a wake. */
  async attachComposioKey(): Promise<boolean> {
    const provider = this.composioKeyProvider()

    if (!provider.hasStoredTokens()) return false

    if (this.attachingComposioKey) return this.attachingComposioKey

    if (this.deps.mcp.mcpConnections[COMPOSIO_KEY_SERVER_ID]?.connectionState === "ready")
      return true

    this.attachingComposioKey = this.deps.attachWithFetch(
      COMPOSIO_KEY_SERVER_ID,
      COMPOSIO_CONNECT_URL,
      async (url, init) => {
        if (String(url) !== COMPOSIO_CONNECT_URL) throw new Error(COMPOSIO_KEY_ERROR)

        const key = ComposioConnectKey.safeParse((await provider.tokens())?.access_token)

        if (!key.success || !provider.hasStoredTokens()) throw new Error(COMPOSIO_KEY_ERROR)

        const headers = new Headers(init?.headers)

        headers.delete("authorization")
        headers.set("x-consumer-api-key", key.data)

        const response = await fetch(COMPOSIO_CONNECT_URL, { ...init, headers, redirect: "manual" })

        if (response.ok) return response

        await response.body?.cancel()

        // No provider error body or redirect location reaches the SDK.
        return new Response(null, { status: response.status < 400 ? 502 : response.status })
      },
    )

    try {
      const ready = await this.attachingComposioKey

      this.composioKeyFailed = !ready

      return ready
    } finally {
      this.attachingComposioKey = undefined
    }
  }

  /** Seal old SDK header credentials before the SDK can restore them as request options. */
  async sealLegacyBearerTokens(): Promise<void> {
    const rows = this.deps.sql<{ id: string; server_url: string; authorization: string }>`
      SELECT id, server_url, json_extract(server_options, ${SDK_BEARER_HEADER}) AS authorization
      FROM cf_agents_mcp_servers
      WHERE json_valid(server_options)
        AND json_extract(server_options, ${SDK_BEARER_HEADER}) GLOB 'Bearer ?*'`

    for (const row of rows) {
      const url = URL.parse(row.server_url)
      const provider = this.bearerProvider()

      provider.serverId = row.id

      if (url?.protocol === "https:" && !url.username && !url.password) {
        await provider.saveTokens({
          access_token: row.authorization.slice("Bearer ".length),
          token_type: "Bearer",
        })
      }

      // Write the seal first. If a wake is interrupted, the old row is picked up on the next wake.
      this.deps.sql`
        UPDATE cf_agents_mcp_servers
        SET callback_url = ${BEARER_RESTORE_MARKER}, client_id = ${provider.clientId}, auth_url = NULL,
            server_options = json_remove(server_options, ${SDK_BEARER_HEADER})
        WHERE id = ${row.id}`
    }
  }

  private async addBearerServer(name: string, url: URL, token: string): Promise<string> {
    if (!isRemoteMcpUrl(url.href)) {
      throw new Error("Use an HTTPS connector URL without a username or password.")
    }

    const id = randomToken(12)
    const provider = this.bearerProvider()

    provider.serverId = id

    try {
      await provider.saveTokens({ access_token: token, token_type: "Bearer" })
      await this.deps.mcp.registerServer(id, {
        name,
        url: url.href,
        callbackUrl: BEARER_RESTORE_MARKER,
        clientId: provider.clientId,
        transport: { authProvider: agentMcpOAuthProvider(provider) },
      })
      const connected = await this.deps.mcp.connectToServer(id)

      if (connected.state === "connected") {
        const discovered = await this.deps.mcp.discoverIfConnected(id)

        if (discovered?.success) return id
      }
    } catch {
      // Provider responses can echo secrets. Only report the connection result.
    }

    await provider.invalidateCredentials("all")
    await this.deps.removeMcpServer(id)

    throw new Error("The MCP server could not connect with this bearer token.")
  }

  /** The native connectors the user added, by id. */
  private nativeConnectors(): Map<string, { name: string; connector: NativeConnectorId }> {
    return new Map(
      this.deps.sql<{ id: string; name: string; connector: string }>`
        SELECT id, name, connector FROM native_connectors`.flatMap((row) => {
        const connector = NativeConnectorId.safeParse(row.connector)

        return connector.success ? [[row.id, { name: row.name, connector: connector.data }]] : []
      }),
    )
  }

  /**
   * Every connected server, remote (the agents SDK's) and native, in one shape, with their tool
   * listings. Native ones are `ready` once signed in, `authenticating` while a sign-in waits.
   */
  connectorState(): {
    servers: Record<string, ConnectorServer>
    tools: McpToolListing[]
  } {
    const state = this.deps.getMcpServers()
    const servers: Record<string, ConnectorServer> = {}
    const pluginServerId = this.deps.pluginServerId()
    const pluginsConfigured = this.deps.pluginsConfigured?.() ?? true

    for (const [id, server] of Object.entries(state.servers)) {
      if (id === pluginServerId && !pluginsConfigured) continue

      servers[id] = {
        name: server.name,
        url: server.server_url,
        state: server.state,
        authUrl: server.auth_url,
        error: server.error,
      }
    }

    const composioKey = this.composioKeyServer()

    if (composioKey) servers[COMPOSIO_KEY_SERVER_ID] = composioKey

    const grants = new Map(
      this.deps.sql<{ server_id: string; auth_url: string | null; signed_in: number }>`
        SELECT server_id, auth_url, ciphertext IS NOT NULL AS signed_in FROM mcp_grants`.map(
        (row) => [row.server_id, row],
      ),
    )
    const tools: McpToolListing[] = []

    for (const tool of state.tools) {
      if (
        tool.serverId === pluginServerId &&
        (!pluginsConfigured || !canUsePluginTool(tool.name))
      ) {
        continue
      }

      const server = servers[tool.serverId]

      if (tool.serverId === COMPOSIO_KEY_SERVER_ID && !server) continue

      if (server && isPersonalComposio(server.url) && !PLUGIN_META_TOOLS.has(tool.name)) continue

      if (server && isHostedExecutor(server.url)) {
        if (!EXECUTOR_TOOLS.has(tool.name)) continue

        if (tool.name === "call") {
          tools.push({ ...tool, callRouter: "executor", annotations: { readOnlyHint: false } })
          continue
        }
      }

      if (server && isTregCatalog(server.url)) {
        if (!TREG_CATALOG_TOOLS.has(tool.name)) continue

        // Treg's read endpoint may deduct credits even though its HTTP method only reads data.
        if (tool.name === "catalog_call_read") {
          tools.push({
            ...tool,
            annotations: { ...tool.annotations, readOnlyHint: false, destructiveHint: true },
          })
          continue
        }
      }

      tools.push(tool)
    }

    for (const [id, native] of this.nativeConnectors()) {
      const grant = grants.get(id)
      const signedIn = grant?.signed_in === 1

      servers[id] = {
        name: native.name,
        url: nativeUrl(native.connector),
        state: signedIn ? "ready" : grant?.auth_url ? "authenticating" : "failed",
        authUrl: signedIn ? null : (grant?.auth_url ?? null),
        error: signedIn || grant?.auth_url ? null : "Sign in again from Settings → Plugins",
      }

      for (const tool of NATIVE_CONNECTORS[native.connector].tools) {
        tools.push({
          serverId: id,
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: tool.annotations,
        })
      }
    }

    return { servers, tools }
  }

  /**
   * Adds the vendor skills of each directory server that is ready (connected and signed in) to
   * the library, once per directory entry. A failed install is logged and never touches the server.
   */
  async installServerSkills(): Promise<void> {
    const { servers } = this.deps.getMcpServers()

    for (const [id, server] of Object.entries(servers)) {
      if (server.state !== "ready" || this.skillsChecked.has(id)) continue

      this.skillsChecked.add(id)

      const entry = FEATURED_MCP_SERVERS.find((featured) => featured.url === server.server_url)

      if (!entry?.skills) continue

      await this.installDirectorySkills(entry.id, entry.skills).catch((cause) => {
        console.warn("vendor skills not installed", {
          server: entry.id,
          error: errorMessage(cause, "unknown error"),
        })
      })
    }
  }

  /**
   * Installs a directory entry's skills at their pinned commit, as non-global skills the user then
   * gives to bots. Skips names the library already has, and never runs twice for one entry, so a
   * skill the user deleted stays deleted.
   */
  private async installDirectorySkills(entryId: string, skills: McpDirectorySkills): Promise<void> {
    const doneKey = `directory-skills:${entryId}`

    if (await this.deps.storage.get<string>(doneKey)) return

    const { owner, repo, commit, path, names } = skills
    const ref = { kind: "github", owner, repo, ref: commit, path, skills: names } as const
    const bundle = await fetchSkillBundle(ref, commit)
    const library = new Set(this.deps.listSkills().map((skill) => skill.name))

    this.deps.storage.transactionSync(() => {
      for (const skill of bundle.skills) {
        if (!library.has(skill.name))
          this.deps.storeInstalledSkill(skill, bundle.source, bundle.version, false)
      }
    })

    await this.deps.storage.put(doneKey, bundle.version)
  }

  /** Searches the public MCP Registry for remote servers (unvetted; the UI says so). */
  async searchMcpDirectory(input: SearchMcpDirectoryInput): Promise<McpDirectoryEntry[]> {
    const { query } = input

    const url = `${MCP_REGISTRY_URL}?${new URLSearchParams({ search: query, limit: "100" })}`
    const response = await fetch(url, { headers: { Accept: "application/json" } })

    if (!response.ok) throw new Error(`The MCP Registry answered ${response.status}`)

    return registryEntries(await response.json()).slice(0, 30)
  }

  async disconnectMcpServer(input: DisconnectMcpServerInput): Promise<void> {
    const { serverId } = input

    // The plugin session's server is not a connection: removing it would drop every bot's opt-in
    // and the next turn would register it again under a new id, with nothing left pointing at it.
    if (serverId === this.deps.pluginServerId()) {
      throw new Error("Plugins are managed by their own sign-in, not by disconnecting this server")
    }

    if (this.nativeConnectors().has(serverId)) {
      this.deps.storage.transactionSync(() => {
        this.deps.sql`DELETE FROM native_connectors WHERE id = ${serverId}`
        this.deps.sql`DELETE FROM mcp_grants WHERE server_id = ${serverId}`
        this.clearBotServerSettings(serverId)
      })
      await this.deps.env.OAUTH_KV.delete(callbackOwnerKey(serverId))

      return
    }

    const name = this.connectorState().servers[serverId]?.name

    if (name && this.changingNames.has(name))
      throw new Error("This connector is already being updated")

    if (name) this.changingNames.add(name)

    try {
      if (serverId === COMPOSIO_KEY_SERVER_ID) {
        await this.composioKeyProvider().invalidateCredentials("all")
      }

      await this.deps.removeMcpServer(serverId)
      this.clearBotServerSettings(serverId)
    } finally {
      if (name) this.changingNames.delete(name)
    }
  }

  private clearBotServerSettings(serverId: string): void {
    this.deps.sql`DELETE FROM bot_mcp_servers WHERE server_id = ${serverId}`
    this.deps.sql`DELETE FROM bot_mcp_tools_off WHERE server_id = ${serverId}`
  }

  /**
   * The servers a bot may opt in to, and the ones the connection list shows. The plugin session's
   * own server is marked `plugin`: Vex registered it, no person added it, and its row belongs to
   * the Plugins screen's app list rather than to the connections.
   */
  listMcpServers(): McpServerSummary[] {
    const state = this.connectorState()
    const pluginServerId = this.deps.pluginServerId()

    return Object.entries(state.servers).map(([id, server]) => ({
      id,
      name: server.name,
      url: server.url,
      state: server.state,
      authUrl: server.authUrl,
      error: server.error,
      toolCount: state.tools.filter((tool) => tool.serverId === id).length,
      tools: state.tools.flatMap((tool) =>
        tool.serverId === id ? [{ name: tool.name, description: tool.description ?? "" }] : [],
      ),
      plugin: id === pluginServerId,
    }))
  }

  /** Replaces the set of MCP servers a bot may use. */
  setBotServers(input: SetBotServersInput): void {
    const { botId, serverIds } = input
    const known = new Set(Object.keys(this.connectorState().servers))

    this.deps.storage.transactionSync(() => {
      this.deps.sql`DELETE FROM bot_mcp_servers WHERE bot_id = ${botId}`

      for (const serverId of new Set(serverIds)) {
        if (known.has(serverId))
          this.deps
            .sql`INSERT INTO bot_mcp_servers (bot_id, server_id) VALUES (${botId}, ${serverId})`
      }
    })
  }

  /** Switches one tool of an allowed server on or off for a bot. */
  setBotTool(input: SetBotToolInput): void {
    const { botId, serverId, toolName, enabled } = input

    if (enabled) {
      this.deps.sql`DELETE FROM bot_mcp_tools_off
        WHERE bot_id = ${botId} AND server_id = ${serverId} AND tool_name = ${toolName}`
    } else {
      this.deps.sql`INSERT OR IGNORE INTO bot_mcp_tools_off (bot_id, server_id, tool_name)
        VALUES (${botId}, ${serverId}, ${toolName})`
    }
  }

  toolsOffOf(botId: number): string[] {
    return this.deps.sql<{ server_id: string; tool_name: string }>`
      SELECT server_id, tool_name FROM bot_mcp_tools_off WHERE bot_id = ${botId}`.map((row) =>
      mcpToolKey(row.server_id, row.tool_name),
    )
  }

  serverIdsOf(botId: number): string[] {
    return this.deps.sql<{
      server_id: string
    }>`SELECT server_id FROM bot_mcp_servers WHERE bot_id = ${botId}`.map((row) => row.server_id)
  }

  /**
   * The MCP tool rows a bot may call this turn, as JSON (`ToolDef[]`): their schemas are free-form,
   * so the BotAgent parses them at its edge. DO RPC for the bot's own BotAgent.
   */
  async toolsForBot(botId: number): Promise<string> {
    const serverIds = this.serverIdsOf(botId)

    if (serverIds.includes(COMPOSIO_KEY_SERVER_ID)) await this.attachComposioKey()

    await this.deps.mcp.waitForConnections({ timeout: 10_000 })

    const state = this.connectorState()
    const names = new Map(Object.entries(state.servers).map(([id, server]) => [id, server.name]))

    const defs: ToolDef[] = mcpToolDefs(
      state.tools,
      names,
      new Set(this.serverIdsOf(botId)),
      new Set(this.toolsOffOf(botId)),
    )

    return JSON.stringify(defs)
  }

  /** Names of the MCP servers a bot may use, for `#name` tags in its messages. DO RPC only. */
  serverNamesForBot(botId: number): string[] {
    const servers = this.connectorState().servers

    return this.serverIdsOf(botId).flatMap((id) => servers[id]?.name ?? [])
  }

  /** Runs one MCP tool for a bot, after checking the bot may use that server. DO RPC only. */
  async callMcpTool(
    botId: number,
    call: { serverId: string; toolName: string; argsJson: string },
  ): Promise<ToolResultText> {
    this.assertMcpToolAllowed(botId, call)

    if (call.serverId === COMPOSIO_KEY_SERVER_ID && !(await this.attachComposioKey())) {
      throw new Error(COMPOSIO_KEY_ERROR)
    }

    const originalNative = this.nativeConnectors().get(call.serverId)

    await this.deps.mcp.waitForConnections({ timeout: 10_000 })

    this.assertMcpToolAllowed(botId, call)

    const native = this.nativeConnectors().get(call.serverId)

    if (native?.connector !== originalNative?.connector)
      throw new Error("That connection changed before the tool could start")

    if (native) {
      const grant = await this.grantAccessToken(call.serverId)

      // Read live settings again after grant preparation, before starting the native action.
      this.assertMcpToolAllowed(botId, call)

      if (this.nativeConnectors().get(call.serverId)?.connector !== native.connector)
        throw new Error("That connection changed before the tool could start")

      if (!grant) throw new Error(`Sign in to ${native.name} again in Settings → Plugins`)

      if ("stale" in grant) throw new Error("That sign-in changed before the tool could start")

      if (!this.isGrantCurrent(call.serverId, grant))
        throw new Error("That sign-in changed before the tool could start")

      const run = this.deps.runNativeTool ?? runNativeTool

      return run(native.connector, call.toolName, JSON.parse(call.argsJson), grant.accessToken)
    }

    const server = this.connectorState().servers[call.serverId]

    if (!server) throw new Error("That server is no longer connected")

    const args = JsonValue.parse(JSON.parse(call.argsJson))

    if (isHostedExecutor(server.url) && call.toolName === "call") {
      const request = ExecutorMcpCall.safeParse(args)

      if (!request.success) throw new Error("Name each Executor action and its inputs.")
    }

    const result = await this.deps.mcp.callTool({
      serverId: call.serverId,
      name: call.toolName,
      arguments: isObject(args) ? args : {},
    })

    return mcpResultText(result)
  }

  private assertMcpToolAllowed(botId: number, call: { serverId: string; toolName: string }): void {
    if (!this.serverIdsOf(botId).includes(call.serverId)) {
      throw new Error("This bot is not allowed to use that server")
    }

    if (this.toolsOffOf(botId).includes(mcpToolKey(call.serverId, call.toolName))) {
      throw new Error("That tool is switched off for this bot")
    }

    if (
      call.serverId === this.deps.pluginServerId() &&
      (this.deps.pluginsConfigured?.() === false || !canUsePluginTool(call.toolName))
    ) {
      throw new Error("That action is unavailable through Vex plugins.")
    }

    const serverUrl =
      call.serverId === COMPOSIO_KEY_SERVER_ID
        ? COMPOSIO_CONNECT_URL
        : this.deps.getMcpServers().servers[call.serverId]?.server_url

    if (serverUrl && isPersonalComposio(serverUrl) && !PLUGIN_META_TOOLS.has(call.toolName)) {
      throw new Error("Vex supports discovery and named app actions on this Composio connection.")
    }

    if (serverUrl && isHostedExecutor(serverUrl) && !EXECUTOR_TOOLS.has(call.toolName)) {
      throw new Error("Vex supports discovery and named app actions on this Executor connection.")
    }

    if (serverUrl && isTregCatalog(serverUrl) && !TREG_CATALOG_TOOLS.has(call.toolName)) {
      throw new Error("Vex supports catalog lookups and data reads on this Treg connection.")
    }
  }

  /**
   * MCP sign-in for this hub: tokens sealed with the user's key, and fixed clients for servers
   * without dynamic client registration.
   */
  createMcpOAuthProvider(callbackUrl: string): AgentMcpOAuthProvider {
    if (callbackUrl === BEARER_RESTORE_MARKER) return agentMcpOAuthProvider(this.bearerProvider())

    const provider = new SealedMcpOAuthProvider(this.deps.storage, this.deps.name, callbackUrl, {
      keys: () => this.deps.openingKeys(),
    })

    return agentMcpOAuthProvider(provider)
  }

  // ── Fixed-client sign-ins (Google's Workspace servers) ─────────────────

  /** Where the issuer sends the user back: one exact URI, registered with the client. */
  private grantRedirectUri(): string {
    return new URL(`/${FIXED_CLIENT_CALLBACK_PATH}`, this.deps.env.VEX_ORIGIN).toString()
  }

  /** Starts (or restarts) a fixed-client server's sign-in; the server card shows its URL. */
  private async startGrant(serverId: string, expectedNonce?: string | null): Promise<string> {
    const native = this.nativeConnectors().get(serverId)
    const fixed = native ? NATIVE_CONNECTORS[native.connector] : null
    const credentials = fixed ? this.oauthClients()[fixed.issuer] : undefined

    if (!fixed || !credentials) throw new Error("This server doesn't use a Vex sign-in")

    const nonce = randomToken(16)
    const verifier = randomToken(48)
    const authUrl = authorizationUrl({
      issuer: fixed.issuer,
      clientId: credentials.clientId,
      redirectUri: this.grantRedirectUri(),
      scopes: fixed.scopes,
      state: `${nonce}.${serverId}`,
      codeChallenge: await pkceChallenge(verifier),
    })

    if (!isUndefined(expectedNonce)) {
      if (expectedNonce === null) {
        this.deps.sql`UPDATE mcp_grants SET nonce = ${nonce}, code_verifier = ${verifier},
          started_at = ${Date.now()}, auth_url = ${authUrl}
          WHERE server_id = ${serverId} AND nonce IS NULL AND ciphertext IS NULL`
      } else {
        this.deps.sql`UPDATE mcp_grants SET nonce = ${nonce}, code_verifier = ${verifier},
          started_at = ${Date.now()}, auth_url = ${authUrl}
          WHERE server_id = ${serverId} AND nonce = ${expectedNonce}`
      }

      return authUrl
    }

    this.deps
      .sql`INSERT INTO mcp_grants (server_id, issuer, nonce, code_verifier, started_at, auth_url)
      VALUES (${serverId}, ${fixed.issuer}, ${nonce}, ${verifier}, ${Date.now()}, ${authUrl})
      ON CONFLICT (server_id) DO UPDATE SET nonce = excluded.nonce,
        code_verifier = excluded.code_verifier, started_at = excluded.started_at,
        auth_url = excluded.auth_url`

    return authUrl
  }

  /**
   * Finishes a fixed-client sign-in from the Worker's shared callback: checks the state, trades
   * the code for tokens and seals them. Throws with a message for the user when it can't.
   */
  async finishGrant(input: { state: string; code: string | null; error: string | null }) {
    const parsed = parseSignInState(input.state)
    const [row] = parsed
      ? this.deps.sql<{
          issuer: string
          nonce: string | null
          code_verifier: string | null
          started_at: number | null
        }>`
          SELECT issuer, nonce, code_verifier, started_at FROM mcp_grants
          WHERE server_id = ${parsed.serverId}`
      : []

    if (!parsed || !row || row.nonce !== parsed.nonce || !row.code_verifier) {
      throw new Error("This sign-in link has expired. Connect the server again.")
    }

    if (input.error || !input.code) throw new Error("Sign-in was cancelled.")

    if (Date.now() - (row.started_at ?? 0) > SIGN_IN_WINDOW_MS) {
      await this.startGrant(parsed.serverId, parsed.nonce)

      throw new Error("This sign-in took too long. Sign in again from Settings → Plugins.")
    }

    const issuer = OAuthClientIssuer.parse(row.issuer)
    const credentials = this.oauthClients()[issuer]

    if (!credentials) throw new Error(ISSUER_SETUP[issuer])

    const tokens = await exchangeCode({
      issuer,
      credentials,
      code: input.code,
      verifier: row.code_verifier,
      redirectUri: this.grantRedirectUri(),
      now: Date.now(),
    })

    await this.saveGrant(parsed.serverId, parsed.nonce, tokens)
  }

  /** Seals a server's tokens and clears its pending sign-in. */
  private async saveGrant(serverId: string, nonce: string, tokens: GrantTokens): Promise<void> {
    const sealed = await seal(
      await this.deps.key(),
      JSON.stringify(tokens),
      `mcp_grants:${serverId}`,
    )

    // Blobs go through `sql.exec`; the agents SDK's `this.deps.sql` rejects ArrayBuffer.
    const updated = this.deps.storage.sql.exec(
      `UPDATE mcp_grants SET nonce = NULL, code_verifier = NULL, started_at = NULL,
        auth_url = NULL, ciphertext = ?, iv = ?, expires_at = ?
      WHERE server_id = ? AND nonce = ?`,
      sealed.ciphertext,
      sealed.iv,
      tokens.expiresAt,
      serverId,
      nonce,
    )

    if (updated.rowsWritten === 0) throw new Error("This sign-in link has expired. Connect again.")
  }

  /** Grants being refreshed now, so concurrent calls share one refresh. */
  private grantRefreshes = new Map<string, Promise<NativeGrantPreparation>>()

  /**
   * A fixed-client server's access token, refreshed when it is about to expire. Undefined before
   * sign-in, or when the issuer refused the refresh (the card then asks to sign in again).
   */
  private async grantAccessToken(serverId: string): Promise<NativeGrantPreparation> {
    const [row] = this.deps.sql<{
      issuer: string
      ciphertext: ArrayBuffer | null
      iv: ArrayBuffer | null
    }>`
      SELECT issuer, ciphertext, iv FROM mcp_grants WHERE server_id = ${serverId}`

    if (!row?.ciphertext || !row.iv) return undefined

    const { plaintext, keyIndex } = await openWithAny(
      await this.deps.openingKeys(),
      { ciphertext: row.ciphertext, iv: row.iv },
      `mcp_grants:${serverId}`,
    )
    const tokens = GrantTokens.parse(JSON.parse(plaintext))

    let expected = { ciphertext: row.ciphertext, iv: row.iv }

    if (keyIndex > 0) {
      const sealed = await seal(await this.deps.key(), plaintext, `mcp_grants:${serverId}`)
      const updated = this.deps.storage.sql.exec(
        "UPDATE mcp_grants SET ciphertext = ?, iv = ? WHERE server_id = ? AND ciphertext = ? AND iv = ?",
        sealed.ciphertext,
        sealed.iv,
        serverId,
        row.ciphertext,
        row.iv,
      )

      if (updated.rowsWritten === 0) return { stale: true }

      expected = sealed
    }

    if (tokens.expiresAt - REFRESH_MARGIN_MS > Date.now())
      return { accessToken: tokens.accessToken, ...expected }

    const running = this.grantRefreshes.get(serverId)

    if (running) return running

    const refresh = this.refreshGrantFor(
      serverId,
      OAuthClientIssuer.parse(row.issuer),
      tokens,
      expected,
    )

    this.grantRefreshes.set(serverId, refresh)

    try {
      return await refresh
    } finally {
      this.grantRefreshes.delete(serverId)
    }
  }

  private async refreshGrantFor(
    serverId: string,
    issuer: OAuthClientIssuer,
    tokens: GrantTokens,
    expected: Pick<BrowserSiteRow, "ciphertext" | "iv">,
  ): Promise<NativeGrantPreparation> {
    const credentials = this.oauthClients()[issuer]

    if (!credentials) return undefined

    try {
      const fresh = await refreshGrant({ issuer, credentials, tokens, now: Date.now() })

      const sealed = await seal(
        await this.deps.key(),
        JSON.stringify(fresh),
        `mcp_grants:${serverId}`,
      )
      const updated = this.deps.storage.sql.exec(
        `UPDATE mcp_grants SET ciphertext = ?, iv = ?, expires_at = ?
        WHERE server_id = ? AND ciphertext = ? AND iv = ?`,
        sealed.ciphertext,
        sealed.iv,
        fresh.expiresAt,
        serverId,
        expected.ciphertext,
        expected.iv,
      )

      if (updated.rowsWritten === 0) return { stale: true }

      return { accessToken: fresh.accessToken, ...sealed }
    } catch (cause) {
      if (!(cause instanceof GrantRefusedError)) throw cause

      // Revoked or expired for good: forget the tokens and ask for a new sign-in.
      const updated = this.deps.storage.sql.exec(
        `UPDATE mcp_grants SET ciphertext = NULL, iv = NULL, expires_at = NULL
        WHERE server_id = ? AND ciphertext = ? AND iv = ?`,
        serverId,
        expected.ciphertext,
        expected.iv,
      )

      if (updated.rowsWritten > 0) {
        const [row] = this.deps.sql<{
          nonce: string | null
        }>`SELECT nonce FROM mcp_grants WHERE server_id = ${serverId}`

        if (!row?.nonce) await this.startGrant(serverId, null)
      }

      return undefined
    }
  }

  /** Checks the exact sealed row version immediately before native dispatch. */
  private isGrantCurrent(serverId: string, grant: PreparedNativeGrant): boolean {
    const rows = this.deps.storage.sql
      .exec(
        "SELECT 1 FROM mcp_grants WHERE server_id = ? AND ciphertext = ? AND iv = ?",
        serverId,
        grant.ciphertext,
        grant.iv,
      )
      .toArray()

    return rows.length > 0
  }

  /** Fixed OAuth clients from the Worker's optional secrets (so not in `Env`). */
  private oauthClients(): Partial<Record<OAuthClientIssuer, OAuthClientCredentials>> {
    const clientId = hasKey(this.deps.env, "GOOGLE_AGENT_CLIENT_ID")
      ? this.deps.env.GOOGLE_AGENT_CLIENT_ID
      : null
    const clientSecret = hasKey(this.deps.env, "GOOGLE_AGENT_CLIENT_SECRET")
      ? this.deps.env.GOOGLE_AGENT_CLIENT_SECRET
      : null

    if (!isNonEmptyString(clientId) || !isNonEmptyString(clientSecret)) return {}

    return { google: { clientId, clientSecret } }
  }
}
