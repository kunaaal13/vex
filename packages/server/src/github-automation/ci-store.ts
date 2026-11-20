import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import {
  githubCiJobs as jobs,
  githubProjectConnections as connections,
} from "../database/d1/github-automation"
import type { GitHubConnection } from "./store"

const JOB_LEASE = 12 * 60_000
const PUBLISH_LEASE = 2 * 60_000
const CANCEL_GRACE = 15_000
const MAX_ATTEMPTS = 2
const finalStatuses = ["completed", "failed", "cancelled"] as const

/** One leased execution of a commit on the selected computer. */
export type CiJob = typeof jobs.$inferSelect

type Head = Pick<CiJob, "pullNumber" | "headSha">
type Runner = { userId: string; runnerId: string }
type EndJob = Pick<CiJob, "exitCode" | "output" | "truncated"> & {
  status: (typeof finalStatuses)[number]
}

/** Owns runner-scoped job delivery and fenced check publication. */
export class GitHubCiStore {
  private readonly db

  constructor(binding: D1Database) {
    this.db = drizzle(binding)
  }

  async configure(connection: GitHubConnection, runnerId: string | null, now = Date.now()) {
    await this.db.batch([
      this.db
        .update(connections)
        .set({ ciRunnerId: runnerId })
        .where(eq(connections.id, connection.id)),
      this.db
        .update(jobs)
        .set({
          status: "cancelled",
          leaseUntil: sql`MIN(${jobs.leaseUntil}, ${now + CANCEL_GRACE})`,
          updatedAt: now,
        })
        .where(
          and(
            eq(jobs.connectionId, connection.id),
            inArray(jobs.status, ["queued", "running"]),
            runnerId ? sql`${jobs.runnerId} <> ${runnerId}` : sql`1`,
          ),
        ),
    ])
  }

  async history(connectionId: string) {
    return this.db
      .select({
        id: jobs.id,
        pullNumber: jobs.pullNumber,
        headSha: jobs.headSha,
        status: jobs.status,
        exitCode: jobs.exitCode,
        output: jobs.output,
        truncated: jobs.truncated,
        updatedAt: jobs.updatedAt,
      })
      .from(jobs)
      .where(eq(jobs.connectionId, connectionId))
      .orderBy(desc(jobs.createdAt))
      .limit(12)
  }

  async enqueue(connection: GitHubConnection, head: Head, now = Date.now()) {
    const { ciRunnerId } = connection

    if (!ciRunnerId) return

    const current = await this.db
      .select({ id: connections.id })
      .from(connections)
      .where(and(eq(connections.id, connection.id), eq(connections.ciRunnerId, ciRunnerId)))

    if (!current.length) return

    await this.db
      .insert(jobs)
      .values({
        ...head,
        id: crypto.randomUUID(),
        connectionId: connection.id,
        runnerId: ciRunnerId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
  }

  async claim(runner: Runner, now = Date.now()) {
    const allowed = this.allowedConnections(runner)
    const ready = and(
      inArray(jobs.connectionId, allowed),
      eq(jobs.runnerId, runner.runnerId),
      inArray(jobs.status, ["queued", "running"]),
      lt(jobs.attempts, MAX_ATTEMPTS),
      or(isNull(jobs.leaseUntil), lte(jobs.leaseUntil, now)),
    )
    const next = this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(ready)
      .orderBy(jobs.createdAt)
      .limit(1)
    const leaseId = crypto.randomUUID()
    const [job] = await this.db
      .update(jobs)
      .set({
        status: "running",
        leaseId,
        leaseUntil: now + JOB_LEASE,
        attempts: sql`${jobs.attempts} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          inArray(jobs.id, next),
          sql`NOT EXISTS (
          SELECT 1 FROM github_ci_jobs AS active
          WHERE active.runner_id = ${runner.runnerId}
            AND active.status IN ('running', 'cancelled')
            AND active.lease_until > ${now}
        )`,
        ),
      )
      .returning()

    if (!job) return null

    const connection = await this.connection(job.connectionId)

    return connection ? { job, connection, leaseId } : null
  }

  async active(id: string, leaseId: string, runner: Runner, now = Date.now()) {
    const [job] = await this.db
      .select()
      .from(jobs)
      .where(this.liveJob(id, leaseId, runner, now))

    return job ?? null
  }

  async activeJobs(now = Date.now()) {
    return this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.status, "running"), gt(jobs.leaseUntil, now)))
      .orderBy(jobs.updatedAt)
      .limit(2)
  }

  async recordActiveCheck(job: CiJob, now = Date.now()) {
    if (!job.leaseId) return

    await this.db
      .update(jobs)
      .set({ updatedAt: now })
      .where(and(eq(jobs.id, job.id), eq(jobs.leaseId, job.leaseId), eq(jobs.status, "running")))
  }

  async closeActive(job: CiJob, now = Date.now()) {
    if (!job.leaseId) return

    await this.db
      .update(jobs)
      .set({
        status: "cancelled",
        leaseUntil: sql`MIN(${jobs.leaseUntil}, ${now + CANCEL_GRACE})`,
        updatedAt: now,
      })
      .where(and(eq(jobs.id, job.id), eq(jobs.leaseId, job.leaseId), eq(jobs.status, "running")))
  }

  async finish(id: string, leaseId: string, runner: Runner, result: EndJob, now = Date.now()) {
    const [job] = await this.db
      .update(jobs)
      .set({ ...result, leaseUntil: null, updatedAt: now })
      .where(this.liveJob(id, leaseId, runner, now))
      .returning({ id: jobs.id })

    if (job) return true

    // The host might have lost our successful response. Its original lease may confirm receipt
    // but cannot change the committed result or access a job on a different computer.
    const [previous] = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.id, id),
          eq(jobs.leaseId, leaseId),
          eq(jobs.runnerId, runner.runnerId),
          inArray(jobs.connectionId, this.allowedConnections(runner)),
          inArray(jobs.status, finalStatuses),
        ),
      )

    return Boolean(previous)
  }

  async cancelSuperseded(
    connectionId: string,
    pullNumber: number,
    currentHead: string,
    observedAt: number,
    now = Date.now(),
  ) {
    await this.db
      .update(jobs)
      .set({
        status: "cancelled",
        leaseUntil: sql`MIN(${jobs.leaseUntil}, ${now + CANCEL_GRACE})`,
        updatedAt: now,
      })
      .where(
        and(
          eq(jobs.connectionId, connectionId),
          eq(jobs.pullNumber, pullNumber),
          lte(jobs.createdAt, observedAt),
          inArray(jobs.status, ["queued", "running"]),
          sql`${jobs.headSha} <> ${currentHead}`,
        ),
      )
  }

  async expire(now = Date.now()) {
    await this.db.batch([
      this.db
        .update(jobs)
        .set({ status: "failed", updatedAt: now })
        .where(
          and(
            eq(jobs.status, "running"),
            lte(jobs.leaseUntil, now),
            eq(jobs.attempts, MAX_ATTEMPTS),
          ),
        ),
      this.db
        .update(jobs)
        .set({ output: null })
        .where(
          and(
            isNotNull(jobs.output),
            inArray(jobs.status, finalStatuses),
            lt(jobs.updatedAt, now - 7 * 86_400_000),
          ),
        ),
    ])
  }

  async claimPublication(now = Date.now()) {
    const next = this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          inArray(jobs.status, finalStatuses),
          isNull(jobs.publishedAt),
          gt(jobs.updatedAt, now - 86_400_000),
          or(isNull(jobs.publishUntil), lte(jobs.publishUntil, now)),
        ),
      )
      .orderBy(jobs.updatedAt)
      .limit(1)
    const lease = crypto.randomUUID()
    const [job] = await this.db
      .update(jobs)
      .set({ publishLease: lease, publishUntil: now + PUBLISH_LEASE })
      .where(inArray(jobs.id, next))
      .returning()

    if (!job) return null

    const connection = await this.connection(job.connectionId)

    return connection ? { job, connection, lease } : null
  }

  async publication(id: string, lease: string, done: boolean, now = Date.now()) {
    const [row] = await this.db
      .update(jobs)
      .set(done ? { publishedAt: now } : { publishIntent: now })
      .where(this.livePublication(id, lease, now))
      .returning({ id: jobs.id })

    return Boolean(row)
  }

  async deferPublication(id: string, lease: string, retryAt: number, now = Date.now()) {
    await this.db
      .update(jobs)
      .set({ publishIntent: null, publishUntil: sql`MAX(${jobs.publishUntil}, ${retryAt})` })
      .where(this.livePublication(id, lease, now))
  }

  private livePublication(id: string, lease: string, now: number) {
    return and(
      eq(jobs.id, id),
      eq(jobs.publishLease, lease),
      gt(jobs.publishUntil, now),
      isNull(jobs.publishedAt),
    )
  }

  async connection(id: string) {
    const [connection] = await this.db.select().from(connections).where(eq(connections.id, id))

    return connection ?? null
  }

  private allowedConnections({ userId, runnerId }: Runner) {
    return this.db
      .select({ id: connections.id })
      .from(connections)
      .where(and(eq(connections.userId, userId), eq(connections.ciRunnerId, runnerId)))
  }

  private liveJob(id: string, leaseId: string, runner: Runner, now: number) {
    return and(
      eq(jobs.id, id),
      eq(jobs.leaseId, leaseId),
      eq(jobs.runnerId, runner.runnerId),
      eq(jobs.status, "running"),
      gt(jobs.leaseUntil, now),
      inArray(jobs.connectionId, this.allowedConnections(runner)),
    )
  }
}
