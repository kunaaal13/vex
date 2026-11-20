import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"

import { user } from "./auth"

/** A short-lived, single-use link between GitHub authorization and a Vex project. */
export const githubProjectStates = sqliteTable(
  "github_project_states",
  {
    hash: text("hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: integer("project_id").notNull(),
    repository: text("repository").notNull(),
    sessionHash: text("session_hash").notNull(),
    verifier: text("verifier"),
    installationId: integer("installation_id"),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [
    index("github_project_states_expiry_idx").on(table.expiresAt),
    uniqueIndex("github_project_states_project_idx").on(table.userId, table.projectId),
  ],
)

/** The immutable GitHub installation and repository IDs bound to a Vex project. */
export const githubProjectConnections = sqliteTable(
  "github_project_connections",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: integer("project_id").notNull(),
    installationId: integer("installation_id").notNull(),
    repositoryId: integer("repository_id").notNull().unique(),
    owner: text("owner").notNull(),
    name: text("name").notNull(),
    defaultBranch: text("default_branch").notNull(),
    ciRunnerId: text("ci_runner_id"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("github_project_connections_project_idx").on(table.userId, table.projectId),
    index("github_project_connections_installation_idx").on(table.installationId),
  ],
)

/** A deduplicated review and its bounded status history for one exact PR head. */
export const githubAutomationRuns = sqliteTable(
  "github_automation_runs",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => githubProjectConnections.id, { onDelete: "cascade" }),
    pullNumber: integer("pull_number").notNull(),
    headSha: text("head_sha").notNull(),
    baseSha: text("base_sha").notNull(),
    status: text("status", { enum: ["queued", "running", "completed", "failed", "cancelled"] })
      .notNull()
      .default("queued"),
    summary: text("summary"),
    result: text("result"),
    attempts: integer("attempts").notNull().default(0),
    reconsider: integer("reconsider", { mode: "boolean" }).notNull().default(false),
    checkId: integer("check_id"),
    checkStartedAt: integer("check_started_at"),
    reviewStartedAt: integer("review_started_at"),
    leaseId: text("lease_id"),
    leaseUntil: integer("lease_until"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("github_automation_runs_head_idx").on(
      table.connectionId,
      table.pullNumber,
      table.headSha,
    ),
    index("github_automation_runs_history_idx").on(table.connectionId, table.createdAt),
    index("github_automation_runs_queue_idx").on(table.status, table.leaseUntil),
  ],
)

/** The latest reported attempt of a GitHub Actions run for the linked project. */
export const githubWorkflowRuns = sqliteTable(
  "github_workflow_runs",
  {
    connectionId: text("connection_id")
      .notNull()
      .references(() => githubProjectConnections.id, { onDelete: "cascade" }),
    runId: integer("run_id").notNull(),
    attempt: integer("attempt").notNull(),
    name: text("name").notNull(),
    headSha: text("head_sha").notNull(),
    status: text("status", { enum: ["queued", "in_progress", "completed"] }).notNull(),
    conclusion: text("conclusion"),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("github_workflow_runs_remote_idx").on(table.connectionId, table.runId),
    index("github_workflow_runs_history_idx").on(table.connectionId, table.updatedAt),
  ],
)

/** One exact PR head for an explicitly selected isolated CI runner. */
export const githubCiJobs = sqliteTable(
  "github_ci_jobs",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => githubProjectConnections.id, { onDelete: "cascade" }),
    runnerId: text("runner_id").notNull(),
    pullNumber: integer("pull_number").notNull(),
    headSha: text("head_sha").notNull(),
    status: text("status", { enum: ["queued", "running", "completed", "failed", "cancelled"] })
      .notNull()
      .default("queued"),
    attempts: integer("attempts").notNull().default(0),
    leaseId: text("lease_id"),
    leaseUntil: integer("lease_until"),
    exitCode: integer("exit_code"),
    credentialHash: text("credential_hash"),
    credentialExpiresAt: integer("credential_expires_at"),
    output: text("output"),
    truncated: integer("truncated", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    publishLease: text("publish_lease"),
    publishUntil: integer("publish_until"),
    publishIntent: integer("publish_intent"),
    publishedAt: integer("published_at"),
  },
  (table) => [
    uniqueIndex("github_ci_jobs_head_idx").on(table.connectionId, table.pullNumber, table.headSha),
    index("github_ci_jobs_runner_idx").on(table.runnerId, table.status, table.leaseUntil),
    index("github_ci_jobs_publisher_idx").on(table.status, table.publishedAt, table.publishUntil),
    index("github_ci_jobs_history_idx").on(table.connectionId, table.createdAt),
  ],
)
