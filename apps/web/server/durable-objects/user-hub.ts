import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { USER_HUB_MIGRATIONS } from "@kriyabot/database/user-hub"
import { Agent } from "agents"

/** One per user (id = userId): bots roster, engine accounts, keys, MCP client. Filled in by phase 1 step 6. */
export class UserHub extends Agent<Env> {
  override onStart(): void {
    applyMigrations(this.ctx.storage, USER_HUB_MIGRATIONS)
  }
}
