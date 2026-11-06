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
]

export const BotRow = z.object({
  id: z.int().positive(),
  name: z.string(),
  role: z.string(),
  engine_id: z.string(),
  model: z.string(),
  created_at: z.int(),
})

export type BotRow = z.infer<typeof BotRow>
