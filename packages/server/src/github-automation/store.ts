import { sha256Text } from "@vex/core/utils/hash"
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import {
  githubAutomationRuns as runs,
  githubCiJobs as jobs,
  githubProjectConnections as connections,
  githubProjectStates as states,
  githubWorkflowRuns as workflows,
} from "../database/d1/github-automation"
import { MAX_REVIEW_ACTIONS_OUTCOMES, type ReviewCiEvidence } from "./review"

const STATE_LIFETIME = 10 * 60_000
const LEASE_DURATION = 3 * 60_000

/** Maximum number of leases granted to one review. */
export const MAX_REVIEW_ATTEMPTS = 3

/** The summary of a queued review a newer commit replaced before any work began on it. */
export const SUPERSEDED_SUMMARY = "A newer commit replaced this one before its review began."

/** The Vex project that owns a verified GitHub repository. */
export type GitHubConnection = typeof connections.$inferSelect

/** Durable state for one exact PR head. */
export type GitHubRun = typeof runs.$inferSelect

type ProjectRef = Pick<GitHubConnection, "userId" | "projectId">
type GitHubRef = Pick<GitHubConnection, "installationId" | "repositoryId">
type InstallState = typeof states.$inferSelect
type NewConnection = Omit<typeof connections.$inferInsert, "id" | "createdAt">
type RunHead = Pick<GitHubRun, "connectionId" | "pullNumber" | "baseSha" | "headSha">
type RunChange = Partial<
  Pick<
    GitHubRun,
    "status" | "summary" | "result" | "checkId" | "checkStartedAt" | "reviewStartedAt"
  >
>
type WorkflowUpdate = typeof workflows.$inferInsert
type WriteIntent = "checkStartedAt" | "reviewStartedAt"

interface RateLimitedWrite {
  intent: WriteIntent | null
  retryAt: number
  deadline: number
}

/** Owns installation states and compare-and-set grants to run or publish a review. */
export class GitHubAutomationStore {
  private readonly db

  constructor(binding: D1Database) {
    this.db = drizzle(binding)
  }

  async beginConnect(input: Omit<InstallState, "hash" | "expiresAt">, now = Date.now()) {
    const state = crypto.randomUUID()
    const hash = await sha256Text(state)
    const values = { ...input, hash, expiresAt: now + STATE_LIFETIME }

    await this.db
      .insert(states)
      .values(values)
      .onConflictDoUpdate({ target: [states.userId, states.projectId], set: values })

    return state
  }

  async takeConnect(state: string, userId: string, sessionHash: string, now = Date.now()) {
    const hash = await sha256Text(state)
    const [row] = await this.db
      .delete(states)
      .where(
        and(
          eq(states.hash, hash),
          eq(states.userId, userId),
          eq(states.sessionHash, sessionHash),
          gt(states.expiresAt, now),
        ),
      )
      .returning()

    return row ?? null
  }

  async connect(input: NewConnection, now = Date.now()) {
    const [row] = await this.db
      .insert(connections)
      .values({ ...input, id: crypto.randomUUID(), createdAt: now })
      .onConflictDoNothing()
      .returning()

    return row ?? null
  }

  async connection(project: ProjectRef) {
    const [row] = await this.db.select().from(connections).where(this.projectFilter(project))

    return row ?? null
  }

  async routedConnection(ref: GitHubRef) {
    const [row] = await this.db
      .select()
      .from(connections)
      .where(
        and(
          eq(connections.installationId, ref.installationId),
          eq(connections.repositoryId, ref.repositoryId),
        ),
      )

    return row ?? null
  }

  async disconnect(project: ProjectRef) {
    const [removed] = await this.db.batch([
      this.db
        .delete(connections)
        .where(this.projectFilter(project))
        .returning({ id: connections.id }),
      this.db
        .delete(states)
        .where(and(eq(states.userId, project.userId), eq(states.projectId, project.projectId))),
    ])

    return removed.length > 0
  }

  async revoke(installationId: number, repositoryIds: readonly number[] | null) {
    const installation = eq(connections.installationId, installationId)

    if (!repositoryIds) {
      await this.db.delete(connections).where(installation)

      return
    }

    for (let start = 0; start < repositoryIds.length; start += 80) {
      await this.db
        .delete(connections)
        .where(
          and(
            installation,
            inArray(connections.repositoryId, repositoryIds.slice(start, start + 80)),
          ),
        )
    }
  }

  async history(connectionId: string) {
    return this.db
      .select({
        id: runs.id,
        pullNumber: runs.pullNumber,
        headSha: runs.headSha,
        status: runs.status,
        summary: runs.summary,
        createdAt: runs.createdAt,
      })
      .from(runs)
      .where(eq(runs.connectionId, connectionId))
      .orderBy(desc(runs.createdAt))
      .limit(20)
  }

  async workflows(connectionId: string) {
    return this.db
      .select({
        runId: workflows.runId,
        attempt: workflows.attempt,
        name: workflows.name,
        headSha: workflows.headSha,
        status: workflows.status,
        conclusion: workflows.conclusion,
        updatedAt: workflows.updatedAt,
      })
      .from(workflows)
      .where(eq(workflows.connectionId, connectionId))
      .orderBy(desc(workflows.updatedAt))
      .limit(20)
  }

  /** Read bounded completed outcomes for this review's exact commit without selecting logs or names. */
  async reviewEvidence({ connectionId, pullNumber, headSha }: Omit<RunHead, "baseSha">) {
    const [[native], actions] = await this.db.batch([
      this.db
        .select({ exitCode: jobs.exitCode })
        .from(jobs)
        .where(
          and(
            eq(jobs.connectionId, connectionId),
            eq(jobs.pullNumber, pullNumber),
            eq(jobs.headSha, headSha),
            eq(jobs.status, "completed"),
            isNotNull(jobs.exitCode),
          ),
        )
        .limit(1),
      this.db
        .select({ conclusion: workflows.conclusion })
        .from(workflows)
        .where(
          and(
            eq(workflows.connectionId, connectionId),
            eq(workflows.headSha, headSha),
            eq(workflows.status, "completed"),
            inArray(workflows.conclusion, ["success", "failure"]),
          ),
        )
        .orderBy(desc(workflows.updatedAt), desc(workflows.runId))
        .limit(MAX_REVIEW_ACTIONS_OUTCOMES),
    ])

    if (!native && !actions.length) return undefined

    const evidence: ReviewCiEvidence = {}

    if (native) evidence.nativeCi = native.exitCode === 0 ? "passed" : "failed"

    if (actions.length) {
      const passed = actions.reduce((count, run) => count + Number(run.conclusion === "success"), 0)

      evidence.githubActions = { passed, failed: actions.length - passed }
    }

    return evidence
  }

  async recordWorkflow(input: WorkflowUpdate) {
    const { connectionId, runId, ...update } = input
    const laterStage = sql`
      CASE excluded.status WHEN 'completed' THEN 2 WHEN 'in_progress' THEN 1 ELSE 0 END >=
      CASE ${workflows.status} WHEN 'completed' THEN 2 WHEN 'in_progress' THEN 1 ELSE 0 END
    `

    await this.db
      .insert(workflows)
      .values({ connectionId, runId, ...update })
      .onConflictDoUpdate({
        target: [workflows.connectionId, workflows.runId],
        set: update,
        setWhere: sql`
          excluded.attempt > ${workflows.attempt} OR (
            excluded.attempt = ${workflows.attempt}
            AND excluded.updated_at >= ${workflows.updatedAt}
            AND ${laterStage}
          )
        `,
      })
  }

  async enqueue(input: RunHead, reconsider: boolean, now = Date.now()) {
    const insert = this.db
      .insert(runs)
      .values({ ...input, id: crypto.randomUUID(), createdAt: now, updatedAt: now })
    const queue = reconsider
      ? insert.onConflictDoUpdate({
          target: [runs.connectionId, runs.pullNumber, runs.headSha],
          set: {
            reconsider: true,
            status: sql`CASE WHEN ${runs.status} = 'cancelled' THEN 'queued' ELSE ${runs.status} END`,
            leaseUntil: sql`CASE WHEN ${runs.status} = 'cancelled' THEN NULL ELSE ${runs.leaseUntil} END`,
            result: sql`CASE WHEN ${runs.status} = 'cancelled' THEN NULL ELSE ${runs.result} END`,
            updatedAt: now,
          },
          setWhere: sql`
            ${runs.status} IN ('running', 'cancelled')
            AND ${runs.reviewStartedAt} IS NULL
            AND ${runs.attempts} < ${MAX_REVIEW_ATTEMPTS}
          `,
        })
      : insert.onConflictDoNothing()
    const [row] = await queue.returning({ id: runs.id })

    if (row) await this.supersede(input, now)

    return row?.id ?? null
  }

  /**
   * Cancels the PR's older heads that are still waiting and untouched: no lease taken, no check
   * written. A head with work started keeps its run, which reconciles its own check when it sees
   * the PR moved on.
   */
  private async supersede(input: RunHead, now: number) {
    await this.db
      .update(runs)
      .set({ status: "cancelled", summary: SUPERSEDED_SUMMARY, leaseUntil: null, updatedAt: now })
      .where(
        and(
          eq(runs.connectionId, input.connectionId),
          eq(runs.pullNumber, input.pullNumber),
          sql`${runs.headSha} <> ${input.headSha}`,
          lt(runs.createdAt, now),
          eq(runs.status, "queued"),
          eq(runs.attempts, 0),
          isNull(runs.checkId),
          isNull(runs.checkStartedAt),
          isNull(runs.reviewStartedAt),
        ),
      )
  }

  /**
   * Puts back a head that was superseded by a delivery that turned out to be older: the PR's real
   * head is `headSha`, so its review must still run.
   */
  async revive(connectionId: string, pullNumber: number, headSha: string, now = Date.now()) {
    await this.db
      .update(runs)
      .set({ status: "queued", summary: null, updatedAt: now })
      .where(
        and(
          eq(runs.connectionId, connectionId),
          eq(runs.pullNumber, pullNumber),
          eq(runs.headSha, headSha),
          eq(runs.status, "cancelled"),
          eq(runs.summary, SUPERSEDED_SUMMARY),
          eq(runs.attempts, 0),
        ),
      )
  }

  /**
   * Runs ready to claim, taking turns between connections: each repository's oldest waiting run
   * comes before any repository's second, so one busy repository cannot hold up the rest.
   */
  async pending(now = Date.now()) {
    const ready = this.db.$with("ready").as(
      this.db
        .select({
          id: runs.id,
          createdAt: runs.createdAt,
          turn: sql<number>`row_number() OVER (PARTITION BY ${runs.connectionId} ORDER BY ${runs.createdAt})`.as(
            "turn",
          ),
        })
        .from(runs)
        .where(this.ready(now)),
    )

    return this.db
      .with(ready)
      .select({ id: ready.id })
      .from(ready)
      .orderBy(sql`${ready.turn}`, ready.createdAt)
      .limit(8)
  }

  async claim(id: string, now = Date.now()) {
    const leaseId = crypto.randomUUID()
    const [run] = await this.db
      .update(runs)
      .set({
        status: "running",
        leaseId,
        leaseUntil: now + LEASE_DURATION,
        attempts: sql`${runs.attempts} + 1`,
        reconsider: false,
        updatedAt: now,
      })
      .where(and(eq(runs.id, id), this.ready(now)))
      .returning()

    if (!run) return null

    const [connection] = await this.db
      .select()
      .from(connections)
      .where(eq(connections.id, run.connectionId))

    return connection ? { run, connection, leaseId } : null
  }

  async renewLease(id: string, leaseId: string, now = Date.now()) {
    const [row] = await this.db
      .update(runs)
      .set({ leaseUntil: now + LEASE_DURATION })
      .where(this.liveLease(id, leaseId, now))
      .returning({ id: runs.id })

    return Boolean(row)
  }

  async cancelStale(id: string, leaseId: string, now = Date.now()) {
    const shouldRequeue = and(
      eq(runs.reconsider, true),
      isNull(runs.reviewStartedAt),
      lt(runs.attempts, MAX_REVIEW_ATTEMPTS),
    )

    await this.db
      .update(runs)
      .set({
        status: sql`CASE WHEN ${shouldRequeue} THEN 'queued' ELSE 'cancelled' END`,
        summary: "The pull request changed.",
        result: sql`CASE WHEN ${shouldRequeue} THEN NULL ELSE ${runs.result} END`,
        leaseId: null,
        leaseUntil: null,
        updatedAt: now,
      })
      .where(this.liveLease(id, leaseId, now))
  }

  async refreshBase(id: string, leaseId: string, baseSha: string, now = Date.now()) {
    const [row] = await this.db
      .update(runs)
      .set({ baseSha, result: null, summary: null, updatedAt: now })
      .where(and(this.liveLease(id, leaseId, now), isNull(runs.reviewStartedAt)))
      .returning({ id: runs.id })

    return Boolean(row)
  }

  async change(id: string, leaseId: string, change: RunChange, now = Date.now()) {
    const [row] = await this.db
      .update(runs)
      .set({ ...change, updatedAt: now })
      .where(this.liveLease(id, leaseId, now))
      .returning({ id: runs.id })

    return Boolean(row)
  }

  async retry(id: string, leaseId: string, attempts: number, limit?: RateLimitedWrite) {
    const now = Date.now()
    const change: RunChange = {}
    const retryAt = Math.max(now + 20_000 * attempts, limit?.retryAt ?? 0)
    const canRetry = limit ? retryAt < limit.deadline : attempts < MAX_REVIEW_ATTEMPTS

    if (limit?.intent) change[limit.intent] = null

    if (!canRetry) {
      await this.change(
        id,
        leaseId,
        {
          ...change,
          status: "failed",
          summary: limit
            ? "GitHub rate limited the review."
            : "GitHub could not confirm the review.",
        },
        now,
      )

      return
    }

    await this.db
      .update(runs)
      .set({
        ...change,
        status: "queued",
        attempts: limit ? Math.max(0, attempts - 1) : attempts,
        leaseId: null,
        leaseUntil: retryAt,
        updatedAt: now,
      })
      .where(this.liveLease(id, leaseId, now))
  }

  async prune(now = Date.now()) {
    await this.db.batch([
      this.db.delete(states).where(lte(states.expiresAt, now)),
      this.db
        .update(runs)
        .set({ status: "failed", summary: "The review did not finish.", updatedAt: now })
        .where(
          and(
            eq(runs.status, "running"),
            lte(runs.leaseUntil, now),
            eq(runs.attempts, MAX_REVIEW_ATTEMPTS),
          ),
        ),
      this.db
        .update(runs)
        .set({ result: null })
        .where(
          and(
            inArray(runs.status, ["completed", "failed", "cancelled"]),
            isNotNull(runs.result),
            lt(runs.updatedAt, now - 7 * 86_400_000),
          ),
        ),
    ])
  }

  private projectFilter(project: ProjectRef) {
    return and(eq(connections.userId, project.userId), eq(connections.projectId, project.projectId))
  }

  private ready(now: number) {
    return and(
      inArray(runs.status, ["queued", "running"]),
      lt(runs.attempts, MAX_REVIEW_ATTEMPTS),
      or(isNull(runs.leaseUntil), lte(runs.leaseUntil, now)),
    )
  }

  private liveLease(id: string, leaseId: string, now: number) {
    return and(
      eq(runs.id, id),
      eq(runs.leaseId, leaseId),
      eq(runs.status, "running"),
      gt(runs.leaseUntil, now),
    )
  }
}
