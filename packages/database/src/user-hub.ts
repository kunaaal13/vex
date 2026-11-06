import { BotAvatarKind, pickAvatar } from "@kriyabot/protocol/bot-avatars"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { z } from "zod"

import type { Migrations } from "./durable-migrations"

/** UserHub SQLite (one per user). Append-only; see `applyMigrations`. */
export const USER_HUB_MIGRATIONS: Migrations = [
  `CREATE TABLE bots (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    engine_id TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `ALTER TABLE bots ADD COLUMN avatar TEXT NOT NULL DEFAULT 'blue-rectangle'`,
  // Sealed with the user's derived key; see @kriyabot/vault. AAD is `api_keys:<provider>`.
  `CREATE TABLE api_keys (
    provider TEXT PRIMARY KEY,
    ciphertext BLOB NOT NULL,
    iv BLOB NOT NULL,
    last4 TEXT NOT NULL,
    added_at INTEGER NOT NULL
  )`,
  // Which of the user's MCP servers a bot may use. Server ids are the agents SDK's own.
  `CREATE TABLE bot_mcp_servers (
    bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    PRIMARY KEY (bot_id, server_id)
  )`,
  // Single tools switched off for a bot on a server it may use. Tools are on unless listed here,
  // so tools a server adds later are available without a visit to the bot's settings.
  `CREATE TABLE bot_mcp_tools_off (
    bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    PRIMARY KEY (bot_id, server_id, tool_name)
  )`,
  // Each engine's last model list (JSON ModelInfo[]), served at once and refreshed in the background.
  `CREATE TABLE model_lists (
    engine_id TEXT PRIMARY KEY,
    models TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  )`,
  // Browsers that asked for Web Push. One row per browser; dropped when the push service says gone.
  `CREATE TABLE push_subs (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
]

export const BotRow = z.object({
  id: z.int().positive(),
  name: z.string(),
  role: z.string(),
  engine_id: z.string(),
  model: z.string(),
  created_at: z.int(),
  avatar: z.string(),
})

export type BotRow = z.infer<typeof BotRow>

/** Row → the wire shape the browser sees. */
export function toBot(
  row: BotRow,
  mcpServerIds: readonly string[] = [],
  toolsOff: readonly string[] = [],
): Bot {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    avatar: BotAvatarKind.safeParse(row.avatar).data ?? pickAvatar([]),
    engineId: row.engine_id,
    model: row.model,
    createdAt: row.created_at,
    mcpServerIds: [...mcpServerIds],
    toolsOff: [...toolsOff],
  }
}

export const ApiKeyRow = z.object({
  provider: z.string(),
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(ArrayBuffer),
  last4: z.string(),
  added_at: z.int(),
})

export type ApiKeyRow = z.infer<typeof ApiKeyRow>
