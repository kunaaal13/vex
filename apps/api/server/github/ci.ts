import { isNull } from "@vex/core/utils/guards"
import { GitHubCiStore } from "@vex/server/github-automation/ci-store"
import { GitHubAutomation } from "@vex/server/github-automation/github"
import { ciCheckOutcome } from "@vex/server/github-automation/publication"

import { githubApp } from "./config"
import { projectLive } from "./project-live"

/** Publish the exact head's terminal check. Raw job output stays in the owning Vex project. */
export async function runGitHubCiPublisher(env: Env) {
  const settings = githubApp(env)

  if (!settings) return

  const github = new GitHubAutomation(settings)
  const store = new GitHubCiStore(env.DB)

  await store.expire()
  const running = await store.activeJobs()

  await Promise.allSettled(
    running.map(async (job) => {
      try {
        const connection = await store.connection(job.connectionId)

        if (!connection) return

        const pr = await github.pullRequest(connection, job.pullNumber)

        if (!pr.open || pr.draft || pr.headSha !== job.headSha) await store.closeActive(job)
      } finally {
        await store.recordActiveCheck(job)
      }
    }),
  )

  for (let attempt = 0; attempt < 2; attempt++) {
    const pending = await store.claimPublication()

    if (!pending) break

    const { job, connection, lease } = pending
    let writeRateLimited = false
    const permitted = async () => {
      const current = await store.connection(connection.id)

      if (!current || current.ciRunnerId !== job.runnerId) return false

      return projectLive(env, {
        userId: connection.userId,
        projectId: connection.projectId,
        runnerId: job.runnerId,
      })
    }

    try {
      const active = await permitted()

      if (!active) {
        await store.publication(job.id, lease, true)

        continue
      }

      const pr = await github.pullRequest(connection, job.pullNumber)
      const stale = !pr.open || pr.draft || pr.headSha !== job.headSha
      const { conclusion, summary } = ciCheckOutcome(job, stale)

      const published = await github.publishCheck(connection, {
        runId: job.id,
        name: "Vex CI",
        headSha: job.headSha,
        status: "completed",
        conclusion,
        summary,
        reconcileOnly: !isNull(job.publishIntent),
        beforeWrite: async () => {
          const allowed = await permitted()

          return allowed ? store.publication(job.id, lease, false) : false
        },
        onRateLimit: async (retryAt) => {
          writeRateLimited = true
          await store.deferPublication(job.id, lease, retryAt)
        },
      })

      if (published) await store.publication(job.id, lease, true)
    } catch {
      if (writeRateLimited) break

      // The next scheduler tick can reconcile after this lease expires.
    }
  }
}
