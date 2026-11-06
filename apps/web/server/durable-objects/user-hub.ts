import { Agent } from "agents"

/** One per user (id = userId): bots roster, engine accounts, keys, MCP client. Filled in by phase 1 step 6. */
export class UserHub extends Agent<Env> {}
