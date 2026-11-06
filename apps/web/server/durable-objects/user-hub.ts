import { botAgentName } from "@kriyabot/auth/access"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { ApiKeyRow, BotRow, toBot, USER_HUB_MIGRATIONS } from "@kriyabot/database/user-hub"
import { DEFAULT_ENGINE, engineById } from "@kriyabot/engines/catalog"
import { listModels } from "@kriyabot/engines/model-lists"
import { pickAvatar } from "@kriyabot/protocol/bot-avatars"
import {
  type ApiKeyProvider,
  type ApiKeySummary,
  type Bot,
  CreateBotInput,
  ListModelsInput,
  type ModelInfo,
  DeleteBotInput,
  RemoveApiKeyInput,
  SetApiKeyInput,
  UpdateBotInput,
} from "@kriyabot/protocol/hub-socket"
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

  /** The models an engine offers, for the bot's model picker. */
  @callable()
  async listModels(input: ListModelsInput): Promise<ModelInfo[]> {
    const { engineId } = ListModelsInput.parse(input)
    const engine = engineById(engineId)

    if (!engine) throw new Error(`Unknown engine: ${engineId}`)

    const cached = this.modelLists.get(engineId)

    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.models

    const apiKey = engine.keyProvider ? await this.getApiKey(engine.keyProvider) : null
    const models = await listModels(engine, { ai: this.env.AI }, apiKey)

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
      .map(toBot)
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

    this.sql`DELETE FROM bots WHERE id = ${botId}`
  }

  /** For the bot's own BotAgent over DO RPC; browsers use `listBots`. */
  getBot(botId: number): Bot | null {
    const [row] = BotRow.array().parse(this.sql`SELECT * FROM bots WHERE id = ${botId}`)

    return row ? toBot(row) : null
  }
}
