import { sql } from "drizzle-orm"
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"

import { user } from "./auth"

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`

/**
 * Bot templates users published for everyone on this Kriyabot instance. `template` holds the
 * template's content as JSON (`BotTemplate` in `@kriyabot/templates/template-schema`, parsed on
 * read): role, skills' text, MCP directory ids, routines. Never memory, chats, keys or tokens.
 * One row per published bot, so publishing the same bot again updates its row.
 */
export const botTemplates = sqliteTable(
  "bot_templates",
  {
    id: text("id").primaryKey(),
    creatorUserId: text("creator_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The creator's display name when they last published. */
    creatorName: text("creator_name").notNull(),
    /** The creator's bot (UserHub `bots.id`) this was published from. */
    sourceBotId: integer("source_bot_id").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull(),
    template: text("template").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).default(now).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).default(now).notNull(),
  },
  (table) => [
    uniqueIndex("bot_templates_source_idx").on(table.creatorUserId, table.sourceBotId),
    index("bot_templates_updated_idx").on(table.updatedAt),
  ],
)

export type BotTemplateRow = typeof botTemplates.$inferSelect
