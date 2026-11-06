import { botAgentName } from "@kriyabot/auth/access"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { BotRow, toBot, USER_HUB_MIGRATIONS } from "@kriyabot/database/user-hub"
import { DEFAULT_ENGINE } from "@kriyabot/engines/catalog"
import { pickAvatar } from "@kriyabot/protocol/bot-avatars"
import { type Bot, CreateBotInput, DeleteBotInput } from "@kriyabot/protocol/hub-socket"
import { Agent, callable, getAgentByName } from "agents"

/** One per user (instance name = userId). Owns the bots roster. */
export class UserHub extends Agent<Env> {
  override onStart(): void {
    applyMigrations(this.ctx.storage, USER_HUB_MIGRATIONS)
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
