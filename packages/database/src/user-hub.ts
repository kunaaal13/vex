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
export function toBot(row: BotRow): Bot {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    avatar: BotAvatarKind.safeParse(row.avatar).data ?? pickAvatar([]),
    engineId: row.engine_id,
    model: row.model,
    createdAt: row.created_at,
  }
}
