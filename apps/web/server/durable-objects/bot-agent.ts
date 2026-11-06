import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { Agent } from "agents"

/** One per bot (instance name = userId:botId): event log, projections, threads. Turns arrive in phase 1 step 7. */
export class BotAgent extends Agent<Env> {
  override onStart(): void {
    applyMigrations(this.ctx.storage, BOT_AGENT_MIGRATIONS)

    // Every bot starts with one thread, so the first message has somewhere to go.
    this.sql`INSERT INTO threads (id, title, created_at)
      SELECT 1, NULL, ${Date.now()} WHERE NOT EXISTS (SELECT 1 FROM threads)`
  }
}
