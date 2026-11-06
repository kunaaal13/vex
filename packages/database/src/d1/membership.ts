import { sql } from "drizzle-orm"
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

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
