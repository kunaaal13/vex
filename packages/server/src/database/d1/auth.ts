import { sql } from "drizzle-orm"
import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core"

/** A Vex account: the local id roles and data hang from, and the WorkOS identity that signs it in. */
export const user = sqliteTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    /** The WorkOS user this account signs in as; null until an imported account first signs in. */
    workosUserId: text("workos_user_id").unique(),
    emailVerified: integer("email_verified", { mode: "boolean" }).default(false).notNull(),
    image: text("image"),
    onboarding: text("onboarding", {
      enum: ["pending", "later", "later-name", "later-computer", "skipped", "complete"],
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  // Sign-in matches an address case-insensitively, as `lower(email)`.
  (table) => [index("user_email_lower_idx").on(sql`lower(${table.email})`)],
)

/**
 * A Vex credential backed by a WorkOS session. The token hash identifies a browser cookie or a
 * desktop bearer token; a ticket awaiting desktop redemption carries its challenge and redeem-by.
 */
export const workosSessions = sqliteTable(
  "workos_sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workosSessionId: text("workos_session_id").notNull(),
    /** The sealed WorkOS session, refreshed with the credential and never sent to a client. */
    sealedSession: text("sealed_session").notNull(),
    accessExpiresAt: integer("access_expires_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    challenge: text("challenge"),
    redeemBy: integer("redeem_by"),
  },
  (table) => [
    index("workos_sessions_provider_idx").on(table.workosSessionId),
    index("workos_sessions_expiry_idx").on(table.expiresAt),
    index("workos_sessions_redeem_idx").on(table.redeemBy),
    index("workos_sessions_user_idx").on(table.userId),
  ],
)

/**
 * A provider id that must never mint a Vex credential: a revoked WorkOS session, or a deleted
 * WorkOS user. The event may arrive before the callback that was already in flight, so the record
 * is kept here and the issuance insert refuses any row whose session or user id is listed.
 */
export const workosRevocations = sqliteTable(
  "workos_revocations",
  {
    workosId: text("workos_id").primaryKey(),
    kind: text("kind").notNull(),
    revokedAt: integer("revoked_at").notNull(),
  },
  (table) => [index("workos_revocations_revoked_idx").on(table.revokedAt)],
)

/**
 * One attempt at the welcome page, kept for one window so the page can be capped per address and
 * per caller. Both subjects use separate keyed hashes so the database holds no raw addresses.
 */
export const welcomeAttempts = sqliteTable(
  "welcome_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    subject: text("subject").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("welcome_attempts_subject_idx").on(table.subject, table.createdAt)],
)

/** A grant created by a Whop purchase invitation. Omitted for manually invited accounts. */
export const whopBuyers = sqliteTable("whop_buyers", {
  email: text("email").primaryKey(),
  memberId: text("member_id").notNull(),
  invitationId: text("invitation_id").unique(),
  // The verified WorkOS id becomes the Vex id. Claim it before creating the local account.
  userId: text("user_id").unique(),
  paidUntil: integer("paid_until").notNull(),
  checkedAt: integer("checked_at").notNull(),
})

/** A short-lived approval linking a browser account to a runner waiting on another device. */
export const runnerDevicePairs = sqliteTable(
  "runner_device_pairs",
  {
    deviceHash: text("device_hash").primaryKey(),
    userCodeHash: text("user_code_hash").notNull().unique(),
    callerHash: text("caller_hash").notNull(),
    name: text("name").notNull(),
    expiresAt: integer("expires_at").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    sealedToken: text("sealed_token"),
  },
  (table) => [
    index("runner_device_pairs_expiry_idx").on(table.expiresAt),
    index("runner_device_pairs_caller_idx").on(table.callerHash, table.expiresAt),
  ],
)
