import { sql } from "drizzle-orm"
import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core"

import { user } from "./auth"

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`

/** Sign-up is invite-only: a code is spent once, optionally locked to one email. */
export const invites = sqliteTable("invites", {
  code: text("code").primaryKey(),
  email: text("email"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).default(now).notNull(),
  usedBy: text("used_by").references(() => user.id, { onDelete: "set null" }),
  usedAt: integer("used_at", { mode: "timestamp_ms" }),
})

export type Invite = typeof invites.$inferSelect

export const ROLES = ["owner", "admin", "member"] as const

export type Role = (typeof ROLES)[number]

export const userRoles = sqliteTable("user_roles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  role: text("role", { enum: ROLES }).notNull(),
})

export type UserRole = typeof userRoles.$inferSelect

/** What the owner allows each user: a monthly turn cap (null = no cap), and whether they are off. */
export const userLimits = sqliteTable("user_limits", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  turnsPerMonth: integer("turns_per_month"),
  disabled: integer("disabled", { mode: "boolean" }).default(false).notNull(),
})

export type UserLimit = typeof userLimits.$inferSelect

/** Each user's usage per calendar month (UTC, `YYYY-MM`): turns started and tokens used. */
export const usageMonths = sqliteTable(
  "usage_months",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    turns: integer("turns").default(0).notNull(),
    inputTokens: integer("input_tokens").default(0).notNull(),
    outputTokens: integer("output_tokens").default(0).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.month] })],
)

export type UsageMonth = typeof usageMonths.$inferSelect
