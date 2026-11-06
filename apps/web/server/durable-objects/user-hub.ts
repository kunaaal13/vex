import { botAgentName } from "@kriyabot/auth/access"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { ApiKeyRow, BotRow, toBot, USER_HUB_MIGRATIONS } from "@kriyabot/database/user-hub"
import type { AcpCredentials } from "@kriyabot/engines/acp-profiles"
import { DEFAULT_ENGINE, engineById } from "@kriyabot/engines/catalog"
import type { DeviceLogin } from "@kriyabot/engines/cli-login"
import { listModels } from "@kriyabot/engines/model-lists"
import { pickAvatar } from "@kriyabot/protocol/bot-avatars"
import {
  type ApiKeyProvider,
  type ApiKeySummary,
  type Bot,
  ConnectMcpServerInput,
  CreateBotInput,
  DisconnectMcpServerInput,
  EngineLoginInput,
  type McpDirectoryEntry,
  SearchMcpDirectoryInput,
  type EngineLoginStatus,
  type McpServerSummary,
  SetBotServersInput,
  SetBotToolInput,
  mcpToolKey,
  ListModelsInput,
  type ModelInfo,
  DeleteBotInput,
  RemoveApiKeyInput,
  SetApiKeyInput,
  UpdateBotInput,
} from "@kriyabot/protocol/hub-socket"
import type { ToolDef } from "@kriyabot/protocol/tool-catalog"
import { isObject } from "@kriyabot/shared/guards"
import { mcpToolDefs } from "@kriyabot/tools/mcp-catalog"
import { MCP_REGISTRY_URL, registryEntries } from "@kriyabot/tools/mcp-directory"
import { mcpResultText, type ToolResultText } from "@kriyabot/tools/mcp-results"
import { open, seal } from "@kriyabot/vault/sealing"
import { deriveUserKey } from "@kriyabot/vault/user-key"
import { Agent, callable, getAgentByName } from "agents"

/** One per user (instance name = userId). Owns the bots roster. */
export class UserHub extends Agent<Env> {
  private userKey: Promise<CryptoKey> | undefined

  /** Provider model lists change rarely; ask at most every 10 minutes per engine. */
  private readonly modelLists = new Map<string, { at: number; models: ModelInfo[] }>()

  override onStart(): void {
    applyMigrations(this.ctx.storage, USER_HUB_MIGRATIONS)

    // MCP OAuth lands on /agents/user-hub/<userId>/callback, then back to Settings.
    this.mcp.configureOAuthCallback({
      successRedirect: `${this.env.BETTER_AUTH_URL}/settings/mcp`,
      errorRedirect: `${this.env.BETTER_AUTH_URL}/settings/mcp?error=sign-in`,
    })
  }

  // ── Sandbox ───────────────────────────────────────────────────────────

  /** Starts this user's container if needed and reports which engine CLIs it has. */
  @callable()
  async checkSandbox(): Promise<{ running: boolean; codex: string }> {
    const sandbox = this.env.SANDBOX.getByName(this.name)

    return sandbox.check()
  }

  /** Starts the engine CLI's own sign-in in the sandbox; the user finishes it at the link shown. */
  @callable()
  async startEngineLogin(input: EngineLoginInput): Promise<DeviceLogin> {
    const { engineId } = EngineLoginInput.parse(input)

    return this.env.SANDBOX.getByName(this.name).startLogin(engineId)
  }

  /** Polled while signing in. When the CLI has written its login, seals it like a pasted key. */
  @callable()
  async engineLoginStatus(input: EngineLoginInput): Promise<EngineLoginStatus> {
    const { engineId } = EngineLoginInput.parse(input)
    const { status, loginFile } = await this.env.SANDBOX.getByName(this.name).collectLogin()
    const provider = engineById(engineId)?.keyProvider

    if (status.state === "done" && loginFile && provider) {
      await this.setApiKey({ provider, key: loginFile })
    }

    return status
  }

  // ── MCP servers ───────────────────────────────────────────────────────

  /** Connects a remote MCP server for this user. OAuth servers come back with an `authUrl` to visit. */
  @callable()
  async connectMcpServer(input: ConnectMcpServerInput): Promise<McpServerSummary> {
    const { name, url, bearerToken } = ConnectMcpServerInput.parse(input)

    if (Object.values(this.getMcpServers().servers).some((server) => server.name === name)) {
      throw new Error(`A server named ${name} is already connected`)
    }

    const { id } = await this.addMcpServer(name, url, {
      callbackHost: this.env.BETTER_AUTH_URL,
      ...(bearerToken
        ? { transport: { headers: { Authorization: `Bearer ${bearerToken}` } } }
        : {}),
    })

    const summary = this.listMcpServers().find((server) => server.id === id)

    if (!summary) throw new Error("The server did not register")

    return summary
  }

  /** Searches the public MCP Registry for remote servers (unvetted; the UI says so). */
  @callable()
  async searchMcpDirectory(input: SearchMcpDirectoryInput): Promise<McpDirectoryEntry[]> {
    const { query } = SearchMcpDirectoryInput.parse(input)
    const url = `${MCP_REGISTRY_URL}?${new URLSearchParams({ search: query, limit: "100" })}`
    const response = await fetch(url, { headers: { Accept: "application/json" } })

    if (!response.ok) throw new Error(`The MCP Registry answered ${response.status}`)

    return registryEntries(await response.json()).slice(0, 30)
  }

  @callable()
  async disconnectMcpServer(input: DisconnectMcpServerInput): Promise<void> {
    const { serverId } = DisconnectMcpServerInput.parse(input)

    await this.removeMcpServer(serverId)

    this.sql`DELETE FROM bot_mcp_servers WHERE server_id = ${serverId}`
    this.sql`DELETE FROM bot_mcp_tools_off WHERE server_id = ${serverId}`
  }

  @callable()
  listMcpServers(): McpServerSummary[] {
    const state = this.getMcpServers()

    return Object.entries(state.servers).map(([id, server]) => ({
      id,
      name: server.name,
      url: server.server_url,
      state: server.state,
      authUrl: server.auth_url,
      error: server.error,
      toolCount: state.tools.filter((tool) => tool.serverId === id).length,
      tools: state.tools
        .filter((tool) => tool.serverId === id)
        .map((tool) => ({ name: tool.name, description: tool.description ?? "" })),
    }))
  }

  /** Replaces the set of MCP servers a bot may use. */
  @callable()
  setBotServers(input: SetBotServersInput): void {
    const { botId, serverIds } = SetBotServersInput.parse(input)
    const known = new Set(Object.keys(this.getMcpServers().servers))

    this.ctx.storage.transactionSync(() => {
      this.sql`DELETE FROM bot_mcp_servers WHERE bot_id = ${botId}`

      for (const serverId of serverIds) {
        if (known.has(serverId))
          this.sql`INSERT INTO bot_mcp_servers (bot_id, server_id) VALUES (${botId}, ${serverId})`
      }
    })
  }

  /** Switches one tool of an allowed server on or off for a bot. */
  @callable()
  setBotTool(input: SetBotToolInput): void {
    const { botId, serverId, toolName, enabled } = SetBotToolInput.parse(input)

    if (enabled) {
      this.sql`DELETE FROM bot_mcp_tools_off
        WHERE bot_id = ${botId} AND server_id = ${serverId} AND tool_name = ${toolName}`
    } else {
      this.sql`INSERT OR IGNORE INTO bot_mcp_tools_off (bot_id, server_id, tool_name)
        VALUES (${botId}, ${serverId}, ${toolName})`
    }
  }

  private toolsOffOf(botId: number): string[] {
    return this.sql<{ server_id: string; tool_name: string }>`
      SELECT server_id, tool_name FROM bot_mcp_tools_off WHERE bot_id = ${botId}`.map((row) =>
      mcpToolKey(row.server_id, row.tool_name),
    )
  }

  private serverIdsOf(botId: number): string[] {
    return this.sql<{
      server_id: string
    }>`SELECT server_id FROM bot_mcp_servers WHERE bot_id = ${botId}`.map((row) => row.server_id)
  }

  /**
   * The MCP tool rows a bot may call this turn, as JSON (`ToolDef[]`): their schemas are free-form,
   * so the BotAgent parses them at its edge. DO RPC for the bot's own BotAgent.
   */
  async toolsForBot(botId: number): Promise<string> {
    await this.mcp.waitForConnections({ timeout: 10_000 })

    const state = this.getMcpServers()
    const names = new Map(Object.entries(state.servers).map(([id, server]) => [id, server.name]))

    const defs: ToolDef[] = mcpToolDefs(
      state.tools,
      names,
      new Set(this.serverIdsOf(botId)),
      new Set(this.toolsOffOf(botId)),
    )

    return JSON.stringify(defs)
  }

  /** Runs one MCP tool for a bot, after checking the bot may use that server. DO RPC only. */
  async callMcpTool(
    botId: number,
    call: { serverId: string; toolName: string; argsJson: string },
  ): Promise<ToolResultText> {
    if (!this.serverIdsOf(botId).includes(call.serverId)) {
      throw new Error("This bot is not allowed to use that server")
    }

    if (this.toolsOffOf(botId).includes(mcpToolKey(call.serverId, call.toolName))) {
      throw new Error("That tool is switched off for this bot")
    }

    await this.mcp.waitForConnections({ timeout: 10_000 })

    const args: unknown = JSON.parse(call.argsJson)
    const result = await this.mcp.callTool({
      serverId: call.serverId,
      name: call.toolName,
      arguments: isObject(args) ? args : {},
    })

    return mcpResultText(result)
  }

  /** This user's sealing key, derived from MASTER_KEY once per instance. */
  private key(): Promise<CryptoKey> {
    this.userKey ??= deriveUserKey(this.env.MASTER_KEY, this.name)

    return this.userKey
  }

  @callable()
  async setApiKey(input: SetApiKeyInput): Promise<ApiKeySummary> {
    const { provider, key } = SetApiKeyInput.parse(input)
    const sealed = await seal(await this.key(), key, `api_keys:${provider}`)
    const summary: ApiKeySummary = { provider, last4: key.slice(-4), addedAt: Date.now() }

    this.ctx.storage.sql.exec(
      `INSERT INTO api_keys (provider, ciphertext, iv, last4, added_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (provider) DO UPDATE SET
          ciphertext = excluded.ciphertext, iv = excluded.iv, last4 = excluded.last4, added_at = excluded.added_at`,
      provider,
      sealed.ciphertext,
      sealed.iv,
      summary.last4,
      summary.addedAt,
    )

    for (const [engineId] of this.modelLists) {
      if (engineById(engineId)?.keyProvider === provider) this.modelLists.delete(engineId)
    }

    return summary
  }

  @callable()
  removeApiKey(input: RemoveApiKeyInput): void {
    const { provider } = RemoveApiKeyInput.parse(input)

    this.sql`DELETE FROM api_keys WHERE provider = ${provider}`
  }

  @callable()
  listApiKeys(): ApiKeySummary[] {
    return this.sql<{ provider: ApiKeyProvider; last4: string; added_at: number }>`
      SELECT provider, last4, added_at FROM api_keys ORDER BY provider`.map((row) => ({
      provider: row.provider,
      last4: row.last4,
      addedAt: row.added_at,
    }))
  }

  /** A CLI's own model list for this login, from the sandbox. "Default" stays first. */
  private async cliModels(engineId: string): Promise<ModelInfo[]> {
    const listed = await this.env.SANDBOX.getByName(this.name).listModels(
      engineId,
      await this.credentialsFor(engineId),
    )

    return [
      { id: "default", label: "Default (the CLI picks)" },
      ...listed.map((model) => ({ id: model.id, label: model.name })),
    ]
  }

  /** A CLI engine's login, opened for one sandbox call. DO RPC for this user's BotAgents only. */
  async credentialsFor(engineId: string): Promise<AcpCredentials> {
    if (engineId !== "codex") throw new Error(`No sandbox login for engine ${engineId}`)

    const codexAuth = await this.getApiKey("codex-auth")

    return { codexAuth, openaiKey: codexAuth ? null : await this.getApiKey("openai") }
  }

  /** The models an engine offers, for the bot's model picker. */
  @callable()
  async listModels(input: ListModelsInput): Promise<ModelInfo[]> {
    const { engineId } = ListModelsInput.parse(input)
    const engine = engineById(engineId)

    if (!engine) throw new Error(`Unknown engine: ${engineId}`)

    const cached = this.modelLists.get(engineId)

    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.models

    const models =
      engine.kind === "cli"
        ? await this.cliModels(engine.id)
        : await listModels(
            engine,
            { ai: this.env.AI },
            engine.keyProvider ? await this.getApiKey(engine.keyProvider) : null,
          )

    this.modelLists.set(engineId, { at: Date.now(), models })

    return models
  }

  /** The plaintext key, for this user's own BotAgents over DO RPC only; never a browser callable. */
  async getApiKey(provider: ApiKeyProvider): Promise<string | null> {
    const [row] = ApiKeyRow.array().parse(
      this.sql`SELECT * FROM api_keys WHERE provider = ${provider}`,
    )

    if (!row) return null

    return open(
      await this.key(),
      { ciphertext: row.ciphertext, iv: row.iv },
      `api_keys:${provider}`,
    )
  }

  @callable()
  async createBot(input: CreateBotInput): Promise<Bot> {
    const { name, role, model, avatar } = CreateBotInput.parse(input)

    const taken = this.sql<{ avatar: string }>`SELECT avatar FROM bots`.map((row) => row.avatar)

    const [row] = BotRow.array().parse(
      this.sql`INSERT INTO bots (name, role, avatar, engine_id, model, created_at)
        VALUES (${name}, ${role}, ${avatar ?? pickAvatar(taken)}, ${DEFAULT_ENGINE.id}, ${model ?? DEFAULT_ENGINE.defaultModel}, ${Date.now()})
        RETURNING *`,
    )

    if (!row) throw new Error("Bot insert returned no row")

    // Starting the BotAgent runs its migrations and creates thread #1.
    await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, row.id))

    return toBot(row)
  }

  @callable()
  listBots(): Bot[] {
    return BotRow.array()
      .parse(this.sql`SELECT * FROM bots ORDER BY created_at`)
      .map((row) => toBot(row, this.serverIdsOf(row.id), this.toolsOffOf(row.id)))
  }

  /** Patches a bot. Switching engine without a model resets the model to that engine's default. */
  @callable()
  updateBot(input: UpdateBotInput): Bot {
    const patch = UpdateBotInput.parse(input)
    const current = this.getBot(patch.botId)

    if (!current) throw new Error("No such bot")

    const engine = patch.engineId ? engineById(patch.engineId) : undefined

    if (patch.engineId && !engine) throw new Error(`Unknown engine: ${patch.engineId}`)

    const model =
      patch.model ??
      (engine && engine.id !== current.engineId ? engine.defaultModel : current.model)

    this.sql`UPDATE bots SET
      name = ${patch.name ?? current.name},
      role = ${patch.role ?? current.role},
      avatar = ${patch.avatar ?? current.avatar},
      engine_id = ${engine?.id ?? current.engineId},
      model = ${model}
      WHERE id = ${patch.botId}`

    const updated = this.getBot(patch.botId)

    if (!updated) throw new Error("No such bot")

    return updated
  }

  @callable()
  async deleteBot(input: DeleteBotInput): Promise<void> {
    const { botId } = DeleteBotInput.parse(input)

    const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

    await bot.destroy()

    this.sql`DELETE FROM bot_mcp_servers WHERE bot_id = ${botId}`
    this.sql`DELETE FROM bot_mcp_tools_off WHERE bot_id = ${botId}`
    this.sql`DELETE FROM bots WHERE id = ${botId}`
  }

  /** For the bot's own BotAgent over DO RPC; browsers use `listBots`. */
  getBot(botId: number): Bot | null {
    const [row] = BotRow.array().parse(this.sql`SELECT * FROM bots WHERE id = ${botId}`)

    return row ? toBot(row, this.serverIdsOf(row.id), this.toolsOffOf(row.id)) : null
  }
}
