import { ROLES } from "@vex/core/auth/roles"
import { sql } from "drizzle-orm"
import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core"

import { user } from "./auth"

export const userRoles = sqliteTable("user_roles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  role: text("role", { enum: ROLES }).notNull(),
})

/** What the owner allows each user: a monthly turn cap (null = no cap), and whether they are off. */
export const userLimits = sqliteTable("user_limits", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  turnsPerMonth: integer("turns_per_month"),
  disabled: integer("disabled", { mode: "boolean" }).default(false).notNull(),
})

/** Authoritative shard and durable transfer state for accounts moved out of core. */
export const accountUsageRoutes = sqliteTable("account_usage_routes", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "restrict" }),
  binding: text("binding").notNull(),
  shardId: text("shard_id").notNull(),
  transferId: text("transfer_id").notNull(),
  phase: text("phase", { enum: ["copying", "sealing", "opening", "active"] }).notNull(),
  blockedAt: integer("blocked_at"),
})

/** Account usage updates waiting for delivery to their pinned write owner. */
export const accountUsageAdjustments = sqliteTable(
  "account_usage_adjustments",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    at: integer("at").notNull(),
    turnsDelta: integer("turns_delta").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    transferId: text("transfer_id"),
    retryAt: integer("retry_at").notNull().default(0),
  },
  (table) => [
    index("account_usage_adjustments_by_owner").on(table.userId, table.transferId),
    index("account_usage_adjustments_retry").on(table.retryAt, table.at),
  ],
)

/** Idempotency receipts for usage adjustments acknowledged across databases. */
export const accountUsageAdjustmentsApplied = sqliteTable(
  "account_usage_adjustments_applied",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    acknowledgedAt: integer("acknowledged_at"),
  },
  (table) => [index("account_usage_adjustments_ack").on(table.acknowledgedAt)],
)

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
  (table) => [
    primaryKey({ columns: [table.userId, table.month] }),
    index("usage_months_by_month").on(table.month, table.userId),
  ],
)

/** Write fence for each closed usage month. */
export const archivedUsageMonths = sqliteTable("archived_usage_months", {
  month: text("month").primaryKey(),
})

/** History databases that hold rows for a closed month. */
export const usageArchiveCatalog = sqliteTable(
  "usage_archive_catalog",
  {
    month: text("month").notNull(),
    archiveId: text("archive_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.month, table.archiveId] })],
)

/** The one source range whose destination was reserved before copying. */
export const usageArchivePending = sqliteTable(
  "usage_archive_pending",
  {
    singleton: integer("singleton").primaryKey(),
    id: text("id").notNull(),
    month: text("month").notNull(),
    archiveId: text("archive_id").notNull(),
    lastUserId: text("last_user_id").notNull(),
  },
  (table) => [check("usage_archive_pending_singleton", sql`${table.singleton} = 1`)],
)

/** The account link for history. A core account delete also removes this link. */
export const usageArchiveSubjects = sqliteTable("usage_archive_subjects", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  subject: text("subject").notNull().unique(),
})

/** Attempts admitted against each platform web provider pool and period. */
export const platformWebUsage = sqliteTable(
  "platform_web_usage",
  {
    pool: text("pool").notNull(),
    period: text("period").notNull(),
    userId: text("user_id").notNull(),
    units: integer("units").notNull(),
  },
  (table) => [primaryKey({ columns: [table.pool, table.period, table.userId] })],
)
