import { isNull } from "@vex/core/shared/guards"
import { GitHubCiStore } from "@vex/server/github-automation/ci-store"
import { GitHubAutomation } from "@vex/server/github-automation/github"
import { isDisabled } from "@vex/server/usage/monthly-turns"

import { githubApp } from "./github-config"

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

      const disabled = await isDisabled(env, connection.userId)

      if (disabled) return false

      const projects = await env.USER_HUB.getByName(connection.userId).listProjects()
      const project = projects.find((item) => item.id === connection.projectId)

      return project?.runnerId === job.runnerId && !project.archived
    }

    try {
      const active = await permitted()

      if (!active) {
        await store.publication(job.id, lease, true)

        continue
      }

      const pr = await github.pullRequest(connection, job.pullNumber)
      const stale = !pr.open || pr.draft || pr.headSha !== job.headSha
      const passed = job.status === "completed" && job.exitCode === 0
      const cancelled = stale || job.status === "cancelled"
      const conclusion = cancelled ? "cancelled" : passed ? "success" : "failure"
      let summary = "The isolated runner did not complete verification. See the Vex project run."

      if (cancelled) summary = "This job was cancelled or the pull request changed."
      else if (passed) summary = "The selected isolated runner passed verification for this commit."
      else if (!isNull(job.exitCode))
        summary = `Verification exited with code ${job.exitCode}. See the Vex project run.`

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
