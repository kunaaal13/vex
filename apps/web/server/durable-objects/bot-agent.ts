import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { Agent } from "agents"

/** One per bot (id = userId:botId): event log, projections, threads. Filled in by phase 1 step 7. */
export class BotAgent extends Agent<Env> {
  override onStart(): void {
    applyMigrations(this.ctx.storage, BOT_AGENT_MIGRATIONS)
  }
}
