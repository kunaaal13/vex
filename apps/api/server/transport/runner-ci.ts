import { redactSecrets } from "@vex/core/memory/rules"
import { accountExists } from "@vex/server/auth/accounts"
import { GitHubCiStore } from "@vex/server/github-automation/ci-store"
import { GitHubAutomation, isTransientGitHubFailure } from "@vex/server/github-automation/github"
import { isDisabled } from "@vex/server/usage/monthly-turns"
import { z } from "zod"

import { githubApp } from "../github/config"
import { projectOnRunner } from "../github/project-live"
import { readBody } from "./read-body"
import { parseRunnerBearer } from "./runner-bearer"

const MAX_OUTPUT = 16_384
const JobPath = /^\/runner\/ci\/jobs\/([0-9a-f-]{36})\/(lease|result)$/
const Result = z.discriminatedUnion("kind", [
  z.object({
    leaseId: z.uuid(),
    kind: z.literal("completed"),
    exitCode: z.int().min(0).max(255),
    output: z.string().max(131_072),
    truncated: z.boolean(),
  }),
  z.object({
    leaseId: z.uuid(),
    kind: z.enum(["cancelled", "timed_out", "unavailable"]),
    exitCode: z.int().min(0).max(255).optional(),
    output: z.string().max(131_072),
    truncated: z.boolean(),
  }),
])

async function authenticatedRunner(
  request: Request,
  env: Env,
  store: GitHubCiStore,
  ciPoll = false,
) {
  const credential = parseRunnerBearer(request.headers.get("Authorization"))

  if (!credential) return null

  if (credential.kind === "ci-job") {
    const runner = await store.credentialRunner(credential.jobId, credential.token)

    if (!runner?.credential) return null

    const disabled = await isDisabled(env, runner.userId)

    if (disabled) return null

    const allowed = await currentProjectAllows(
      env,
      runner.userId,
      runner.credential.projectId,
      runner.runnerId,
    )

    return allowed ? runner : null
  }

  const { userId, runnerId, secret } = credential
  const exists = await accountExists(env.DB, userId)

  if (!exists) return null

  const disabled = await isDisabled(env, userId)

  if (disabled) return null

  const verified = await env.RUNNER_HUB.getByName(userId).verifyRunner(runnerId, secret, ciPoll)

  return verified ? { userId, runnerId } : null
}

function reply(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } })
}

function currentProjectAllows(env: Env, userId: string, projectId: number, runnerId: string) {
  return projectOnRunner(env, { userId, projectId, runnerId })
}

/** The dedicated CI process pulls one bounded source archive using its own runner identity. */
export async function runnerCi(request: Request, env: Env, url: URL) {
  const settings = githubApp(env)

  if (!settings) return reply(404)

  const claimPoll = url.pathname === "/runner/ci/claim" && request.method === "POST"
  const route = JobPath.exec(url.pathname)
  const leasePoll = route?.[2] === "lease" && request.method === "GET"
  const id = z.uuid().safeParse(route?.[1])
  const lease = z.uuid().safeParse(request.headers.get("X-Vex-Job-Lease"))
  const store = new GitHubCiStore(env.DB)
  const runner = await authenticatedRunner(
    request,
    env,
    store,
    claimPoll || (leasePoll && id.success && lease.success),
  )

  if (!runner) return reply(401)

  if (claimPoll) {
    const claim = await store.claim(runner)

    if (!claim) return reply(204)

    const { job, connection, leaseId } = claim
    const github = new GitHubAutomation(settings)

    try {
      const permitted = await currentProjectAllows(
        env,
        runner.userId,
        connection.projectId,
        runner.runnerId,
      )
      const archive = permitted ? await github.sourceArchive(connection, job) : null

      if (!archive) {
        await store.finish(job.id, leaseId, runner, {
          status: "cancelled",
          exitCode: null,
          output: "Source is no longer current or belongs to a different repository.",
          truncated: false,
        })

        return reply(204)
      }

      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", archive))
      const hash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")
      const allowed = await currentProjectAllows(
        env,
        runner.userId,
        connection.projectId,
        runner.runnerId,
      )
      const stillAuthorized = allowed ? await authenticatedRunner(request, env, store) : null

      if (!stillAuthorized) return reply(409)

      const active = await store.active(job.id, leaseId, runner)

      if (!active) return reply(409)

      return new Response(archive, {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/x-tar",
          "X-Vex-Job-Id": job.id,
          "X-Vex-Job-Lease": leaseId,
          "X-Vex-Head-Sha": job.headSha,
          "X-Vex-Source-Sha256": hash,
        },
      })
    } catch (cause) {
      // A passing GitHub failure leaves the job for another attempt; only the last one fails it.
      const requeued = isTransientGitHubFailure(cause)
        ? await store.requeue(job.id, leaseId, runner)
        : false

      if (!requeued) {
        await store.finish(job.id, leaseId, runner, {
          status: "failed",
          exitCode: null,
          output: "Vex could not stage the pinned source archive.",
          truncated: false,
        })
      }

      return reply(503)
    }
  }

  if (!id.success) return reply(404)

  if (leasePoll) {
    if (!lease.success) return reply(400)

    const job = await store.active(id.data, lease.data, runner)

    if (!job) return reply(409)

    const connection = await store.connection(job.connectionId)
    const allowed =
      connection &&
      (await currentProjectAllows(env, runner.userId, connection.projectId, runner.runnerId))

    return reply(allowed ? 204 : 409)
  }

  if (route?.[2] === "result" && request.method === "POST") {
    const bytes = await readBody(request.body, 1024 * 1024)

    if (!bytes) return reply(413)

    const json = await new Response(bytes).json().catch(() => null)
    const result = Result.safeParse(json)

    if (!result.success) return reply(400)

    const { leaseId, kind, exitCode, output, truncated } = result.data
    const active = await store.active(id.data, leaseId, runner)

    if (active) {
      const connection = await store.connection(active.connectionId)
      const allowed =
        connection &&
        (await currentProjectAllows(env, runner.userId, connection.projectId, runner.runnerId))

      if (!allowed) {
        await store.closeActive(active)

        return reply(409)
      }
    }

    const cleaned = redactSecrets(output)
    const status =
      kind === "completed" ? "completed" : kind === "cancelled" ? "cancelled" : "failed"
    const accepted = await store.finish(id.data, leaseId, runner, {
      status,
      exitCode: exitCode ?? null,
      output: cleaned.slice(0, MAX_OUTPUT) || null,
      truncated: truncated || cleaned.length > MAX_OUTPUT,
    })

    return reply(accepted ? 204 : 409)
  }

  return reply(405)
}
