import { botAgentName } from "@kriyabot/auth/access"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { ApiKeyRow, BotRow, toBot, USER_HUB_MIGRATIONS } from "@kriyabot/database/user-hub"
import { DEFAULT_ENGINE } from "@kriyabot/engines/catalog"
import { pickAvatar } from "@kriyabot/protocol/bot-avatars"
import {
  type ApiKeyProvider,
  type ApiKeySummary,
  type Bot,
  CreateBotInput,
  DeleteBotInput,
  RemoveApiKeyInput,
  SetApiKeyInput,
} from "@kriyabot/protocol/hub-socket"
import { open, seal } from "@kriyabot/vault/sealing"
import { deriveUserKey } from "@kriyabot/vault/user-key"
import { Agent, callable, getAgentByName } from "agents"

/** One per user (instance name = userId). Owns the bots roster. */
export class UserHub extends Agent<Env> {
  private userKey: Promise<CryptoKey> | undefined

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
