import { isNull } from "@vex/core/shared/guards"
import {
  DEFAULT_REVIEW_MODEL,
  generateReviewText,
  isRetryableReviewError,
} from "@vex/engines/review-gen"
import { GitHubCiStore } from "@vex/server/github-automation/ci-store"
import { GitHubAutomation, type GitHubPullRequest } from "@vex/server/github-automation/github"
import { reviewPullRequest } from "@vex/server/github-automation/review"
import {
  GitHubAutomationStore,
  MAX_REVIEW_ATTEMPTS,
  type GitHubConnection,
} from "@vex/server/github-automation/store"
import { isDisabled } from "@vex/server/usage/monthly-turns"
import { z } from "zod"

import { githubApp } from "./github-config"

const CHECK_NAME = "Vex PR review"
const REVIEW_TIMEOUT = 70_000
const RATE_LIMIT_WINDOW = 86_400_000
const Publication = z.object({
  summary: z.string().max(1000),
  failed: z.boolean(),
  comments: z
    .array(z.object({ path: z.string(), line: z.int().positive(), body: z.string() }))
    .max(12),
})

type Publication = z.infer<typeof Publication>

function reviewBody(text: string) {
  return text.replace(/@/g, "@\u200b").replace(/<!--/g, "&lt;!--").slice(0, 2000)
}

async function activeProject(env: Env, connection: GitHubConnection) {
  const disabled = await isDisabled(env, connection.userId)

  if (disabled) return false

  const projects = await env.USER_HUB.getByName(connection.userId).listProjects()

  return projects.some((project) => project.id === connection.projectId && !project.archived)
}

/** Scheduled execution is independent of the webhook request and can resume after interruption. */
export async function runGitHubReviews(env: Env) {
  const config = githubApp(env)

  if (!config) return

  const store = new GitHubAutomationStore(env.DB)
  const github = new GitHubAutomation(config)
  const pending = await store.pending()

  await Promise.all(pending.slice(0, 2).map(({ id }) => processReview(env, store, github, id)))
  await store.prune()
}

async function processReview(
  env: Env,
  store: GitHubAutomationStore,
  github: GitHubAutomation,
  id: string,
) {
  const claim = await store.claim(id)

  if (!claim) return

  const { run, connection, leaseId } = claim
  const { headSha, baseSha, pullNumber } = run
  const request = { headSha, baseSha, pullNumber }
  const check = { runId: id, name: CHECK_NAME, headSha }
  const canPublish = async () => {
    const active = await activeProject(env, connection)

    if (active) return store.renewLease(id, leaseId)

    await store.change(id, leaseId, {
      status: "cancelled",
      summary: "The project is no longer available.",
    })

    return false
  }
  let checkId = run.checkId
  let writeRateLimited = false
  const onRateLimit = (intent: "checkStartedAt" | "reviewStartedAt" | null) => {
    return async (retryAt: number) => {
      writeRateLimited = true
      await store.retry(id, leaseId, run.attempts, {
        intent,
        retryAt,
        deadline: run.createdAt + RATE_LIMIT_WINDOW,
      })
    }
  }
  const finishCheck = (remoteId: number, conclusion: "neutral" | "cancelled", summary: string) =>
    github.publishCheck(connection, {
      ...check,
      remoteId,
      status: "completed",
      conclusion,
      summary,
      beforeWrite: canPublish,
      onRateLimit: onRateLimit(null),
    })

  const openHead = (pr: GitHubPullRequest) => pr.open && !pr.draft && pr.headSha === headSha
  const current = (pr: GitHubPullRequest) => openHead(pr) && pr.baseSha === request.baseSha
  const refreshBase = async (pr: GitHubPullRequest) => {
    if (!openHead(pr) || !isNull(run.reviewStartedAt) || pr.baseSha === request.baseSha)
      return false

    const refreshed = await store.refreshBase(id, leaseId, pr.baseSha)

    if (refreshed) request.baseSha = pr.baseSha

    return refreshed
  }
  const requeueChangedBase = async (pr: GitHubPullRequest) => {
    const refreshed = await refreshBase(pr)

    if (refreshed) await store.retry(id, leaseId, run.attempts)

    return refreshed
  }
  const cancelStale = async () => {
    if (checkId) await finishCheck(checkId, "cancelled", "The pull request changed.")

    await store.cancelStale(id, leaseId)
  }

  try {
    const permitted = await canPublish()

    if (!permitted) return

    const observedAt = Date.now()
    const pr = await github.pullRequest(connection, pullNumber)

    if (connection.ciRunnerId && pr.open && !pr.draft)
      await new GitHubCiStore(env.DB).cancelSuperseded(
        connection.id,
        pullNumber,
        pr.headSha,
        observedAt,
      )

    await refreshBase(pr)
    const hasReviewIntent = !isNull(run.reviewStartedAt) && !isNull(run.result)

    if (!current(pr) && !hasReviewIntent) {
      if (!checkId && run.checkStartedAt) {
        checkId = await github.publishCheck(connection, {
          ...check,
          status: "in_progress",
          summary: "",
          reconcileOnly: true,
        })
      }

      await cancelStale()

      return
    }

    if (isNull(checkId)) {
      const allowed = await canPublish()

      if (!allowed) return

      checkId = await github.publishCheck(connection, {
        ...check,
        status: "in_progress",
        summary: "Reviewing the changes for this commit.",
        reconcileOnly: !isNull(run.checkStartedAt),
        beforeWrite: async () => {
          const currentLease = await canPublish()

          return currentLease ? store.change(id, leaseId, { checkStartedAt: Date.now() }) : false
        },
        onRateLimit: onRateLimit("checkStartedAt"),
      })

      if (isNull(checkId)) throw new Error("Check creation was not confirmed")

      const recorded = await store.change(id, leaseId, { checkId })

      if (!recorded) return
    }

    const saved =
      run.result && request.baseSha === baseSha ? Publication.parse(JSON.parse(run.result)) : null
    const drafted = saved ?? (await draftReview(env, store, github, connection, request))

    if (drafted === "retry" && run.attempts < MAX_REVIEW_ATTEMPTS) {
      await store.retry(id, leaseId, run.attempts)

      return
    }

    const publication: Publication | null =
      drafted === "retry"
        ? {
            failed: true,
            summary: "The review provider remained unavailable after retries.",
            comments: [],
          }
        : drafted

    if (!publication) {
      const allowed = await canPublish()

      if (!allowed) return

      const latest = await github.pullRequest(connection, pullNumber)
      const requeued = await requeueChangedBase(latest)

      if (!requeued) await cancelStale()

      return
    }

    if (!saved) {
      const recorded = await store.change(id, leaseId, {
        result: JSON.stringify(publication),
        summary: publication.summary,
      })

      if (!recorded) return
    }

    if (!publication.failed) {
      const allowed = await canPublish()

      if (!allowed) return

      const reviewId = await github.publishReview(connection, {
        ...request,
        runId: id,
        body: publication.summary,
        comments: publication.comments,
        reconcileOnly: !isNull(run.reviewStartedAt),
        beforeWrite: async () => {
          const currentLease = await canPublish()

          return currentLease ? store.change(id, leaseId, { reviewStartedAt: Date.now() }) : false
        },
        onRateLimit: onRateLimit("reviewStartedAt"),
      })

      if (isNull(reviewId)) {
        if (!isNull(run.reviewStartedAt)) throw new Error("Review publication was not confirmed")

        const latest = await github.pullRequest(connection, pullNumber)

        if (current(latest)) throw new Error("Review publication was not confirmed")

        const allowedToFinish = await canPublish()

        if (!allowedToFinish) return

        const requeued = await requeueChangedBase(latest)

        if (!requeued) await cancelStale()

        return
      }
    }

    const allowed = await canPublish()

    if (!allowed) return

    const completed = await finishCheck(checkId, "neutral", publication.summary)

    if (!completed) return

    await store.change(id, leaseId, {
      status: publication.failed ? "failed" : "completed",
      summary: publication.summary,
    })
  } catch {
    if (writeRateLimited) return

    if (checkId && run.attempts >= MAX_REVIEW_ATTEMPTS) {
      await finishCheck(
        checkId,
        "neutral",
        "Vex could not confirm the review. See the project run.",
      ).catch(() => null)
    }

    await store.retry(id, leaseId, run.attempts)
  }
}

async function draftReview(
  env: Env,
  store: GitHubAutomationStore,
  github: GitHubAutomation,
  connection: GitHubConnection,
  request: { headSha: string; baseSha: string; pullNumber: number },
): Promise<Publication | "retry" | null> {
  const apiKey = await env.USER_HUB.getByName(connection.userId).getApiKey("opencode-go")

  if (!apiKey)
    return {
      failed: true,
      summary: "Connect an OpenCode Go key in Vex before running PR reviews.",
      comments: [],
    }

  const [context, ciEvidence] = await Promise.all([
    github.reviewContext(connection, {
      ...request,
      skillPaths: [
        "AGENTS.md",
        ".agents/skills/code-review/SKILL.md",
        ".agents/skills/code-conventions/SKILL.md",
      ],
    }),
    store
      .reviewEvidence({
        connectionId: connection.id,
        pullNumber: request.pullNumber,
        headSha: request.headSha,
      })
      .catch(() => undefined),
  ])

  if (!context) return null

  let providerUnavailable = false
  const result = await reviewPullRequest(
    {
      headSha: request.headSha,
      files: context.files,
      incomplete: context.incomplete,
      trustedInstructions: context.skills.map(({ path, content }) => ({ path, text: content })),
      ciEvidence,
    },
    ({ system, prompt, signal }) =>
      generateReviewText(
        { ai: env.AI },
        { apiKey, model: DEFAULT_REVIEW_MODEL, system, prompt, signal },
      ).catch((cause) => {
        if (isRetryableReviewError(cause)) providerUnavailable = true

        throw cause
      }),
    AbortSignal.timeout(REVIEW_TIMEOUT),
  )

  if (result.status === "failed") {
    if (providerUnavailable) return "retry"

    return {
      failed: true,
      summary: "The review model did not return a valid result.",
      comments: [],
    }
  }

  const comments = result.findings
    .flatMap((finding) =>
      finding.side === "RIGHT"
        ? [
            {
              path: finding.path,
              line: finding.line,
              body: reviewBody(`**${finding.title}** (${finding.severity})\n\n${finding.body}`),
            },
          ]
        : [],
    )
    .slice(0, 12)
  const coverage =
    result.status === "completed"
      ? `Reviewed ${result.reviewedFiles} changed files.`
      : `Partial review. Reviewed ${result.reviewedFiles} changed files. Some files or checks were unavailable.`
  const count = comments.length
    ? `${comments.length} findings are attached to changed lines.`
    : "No inline findings."
  const removed = result.findings
    .flatMap((finding) =>
      finding.side === "LEFT" ? [`- ${finding.path}:${finding.line} — ${finding.title}`] : [],
    )
    .slice(0, 3)
  const removals = removed.length ? `\n\nFindings on removed lines:\n${removed.join("\n")}` : ""
  const summary =
    result.status === "skipped"
      ? "No reviewable text changes were available."
      : reviewBody(`${coverage} ${count}${removals}`).slice(0, 1000)

  return {
    failed: result.status === "skipped",
    summary,
    comments,
  }
}
