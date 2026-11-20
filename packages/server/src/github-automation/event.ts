import { deliveryHeaders } from "@vex/core/triggers/webhooks"
import { z } from "zod"

import { verifyDelivery } from "../triggers/webhook-signature"

const Id = z.int().positive()
const Sha = z.string().regex(/^[0-9a-f]{40}$/)
const Actor = z.object({ id: Id })
const Action = z.object({ action: z.string() })
const PullRequestAction = z.enum([
  "opened",
  "reopened",
  "synchronize",
  "ready_for_review",
  "converted_to_draft",
  "closed",
  "edited",
])
const PullRequest = z.object({
  action: PullRequestAction,
  installation: Actor,
  repository: Actor,
  number: Id,
  pull_request: z.object({
    base: z.object({ sha: Sha, repo: Actor }),
    head: z.object({ sha: Sha, repo: Actor.nullish() }),
    draft: z.boolean(),
  }),
})
const Push = z.object({
  installation: Actor,
  repository: Actor,
  ref: z.string().max(1024),
  after: Sha,
  deleted: z.boolean(),
})
const Installation = z.object({ installation: Actor })
const InstallationRepositories = Installation.extend({ repositories_removed: z.array(Actor) })
const RepositoryTransfer = Installation.extend({ repository: Actor })
const WorkflowRunAction = z.enum(["requested", "in_progress", "completed"])
const WorkflowRunConclusion = z.enum([
  "action_required",
  "cancelled",
  "failure",
  "neutral",
  "skipped",
  "stale",
  "startup_failure",
  "success",
  "timed_out",
])
const WorkflowRun = z.object({
  action: WorkflowRunAction,
  installation: Actor,
  repository: Actor,
  workflow_run: z.object({
    id: Id,
    run_attempt: Id,
    name: z.string().trim().max(255).nullable(),
    head_sha: Sha,
    conclusion: WorkflowRunConclusion.nullable(),
    updated_at: z.iso.datetime({ offset: true }),
    repository: Actor,
  }),
})
const WORKFLOW_STATUS = {
  requested: "queued",
  in_progress: "in_progress",
  completed: "completed",
} as const

/** GitHub fields needed to route an authenticated delivery, without user-authored text. */
export type GitHubEvent =
  | {
      kind: "pull_request"
      deliveryId: string
      installationId: number
      repositoryId: number
      action: z.infer<typeof PullRequestAction>
      pullNumber: number
      baseSha: string
      headSha: string
      headRepositoryId: number | null
      draft: boolean
    }
  | {
      kind: "push"
      deliveryId: string
      installationId: number
      repositoryId: number
      ref: string
      headSha: string
    }
  | {
      kind: "workflow_run"
      deliveryId: string
      installationId: number
      repositoryId: number
      runId: number
      attempt: number
      name: string
      headSha: string
      status: (typeof WORKFLOW_STATUS)[keyof typeof WORKFLOW_STATUS]
      conclusion: z.infer<typeof WorkflowRunConclusion> | null
      updatedAt: number
    }
  | {
      kind: "revocation"
      deliveryId: string
      installationId: number
      /** A null list revokes every linked repository in the installation. */
      repositoryIds: number[] | null
    }

/** Receipt classification for the app's webhook endpoint. */
export type GitHubEventResult =
  | { status: "invalid-signature" | "invalid-payload" | "ignored" }
  | { status: "accepted"; event: GitHubEvent }

interface GitHubEventInput {
  headers: Headers
  body: ArrayBuffer
  secret: string
}

const Json = z.json()

function parseBody(body: ArrayBuffer) {
  try {
    return Json.safeParse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(body)),
    )
  } catch {
    return null
  }
}

/** Authenticate the raw GitHub App delivery before interpreting any routing fields. */
export async function parseGitHubEvent(input: GitHubEventInput): Promise<GitHubEventResult> {
  const { headers, body, secret } = input

  if (!secret) return { status: "invalid-signature" }

  const signedHeaders = deliveryHeaders(headers)
  const signature = await verifyDelivery({
    scheme: "hmac",
    headers: { ...signedHeaders, vexSignature: null, vexTimestamp: null },
    body,
    secret,
    now: Date.now(),
    bodyTimestamp: null,
  })

  if (signature !== "valid") return { status: "invalid-signature" }

  const event = signedHeaders.githubEvent

  if (event === "ping") return { status: "ignored" }

  const deliveryId = headers.get("x-github-delivery")

  if (!deliveryId || !/^[a-zA-Z0-9_-]{1,128}$/.test(deliveryId))
    return { status: "invalid-payload" }

  const parsed = parseBody(body)

  if (!parsed?.success) return { status: "invalid-payload" }

  const payload = parsed.data

  if (event === "pull_request") {
    const action = Action.safeParse(payload)

    if (!action.success) return { status: "invalid-payload" }

    if (!PullRequestAction.safeParse(action.data.action).success) return { status: "ignored" }

    const pull = PullRequest.safeParse(payload)

    if (!pull.success) return { status: "invalid-payload" }

    const value = pull.data

    if (value.repository.id !== value.pull_request.base.repo.id)
      return { status: "invalid-payload" }

    return {
      status: "accepted",
      event: {
        kind: "pull_request",
        deliveryId,
        installationId: value.installation.id,
        repositoryId: value.repository.id,
        action: value.action,
        pullNumber: value.number,
        baseSha: value.pull_request.base.sha,
        headSha: value.pull_request.head.sha,
        headRepositoryId: value.pull_request.head.repo?.id ?? null,
        draft: value.pull_request.draft,
      },
    }
  }

  if (event === "push") {
    const push = Push.safeParse(payload)

    if (!push.success) return { status: "invalid-payload" }

    const value = push.data

    if (value.deleted || !value.ref.startsWith("refs/heads/")) return { status: "ignored" }

    return {
      status: "accepted",
      event: {
        kind: "push",
        deliveryId,
        installationId: value.installation.id,
        repositoryId: value.repository.id,
        ref: value.ref,
        headSha: value.after,
      },
    }
  }

  if (event === "workflow_run") {
    const action = Action.safeParse(payload)

    if (!action.success) return { status: "invalid-payload" }

    if (!WorkflowRunAction.safeParse(action.data.action).success) return { status: "ignored" }

    const run = WorkflowRun.safeParse(payload)

    if (!run.success) return { status: "invalid-payload" }

    const value = run.data
    const workflow = value.workflow_run
    const status = WORKFLOW_STATUS[value.action]

    if (workflow.repository.id !== value.repository.id) return { status: "invalid-payload" }

    if (status === "completed" && !workflow.conclusion) return { status: "invalid-payload" }

    return {
      status: "accepted",
      event: {
        kind: "workflow_run",
        deliveryId,
        installationId: value.installation.id,
        repositoryId: value.repository.id,
        runId: workflow.id,
        attempt: workflow.run_attempt,
        name: workflow.name || "Workflow",
        headSha: workflow.head_sha,
        status,
        conclusion: status === "completed" ? workflow.conclusion : null,
        updatedAt: Date.parse(workflow.updated_at),
      },
    }
  }

  if (event === "installation" || event === "installation_repositories" || event === "repository") {
    const action = Action.safeParse(payload)

    if (!action.success) return { status: "invalid-payload" }

    if (event === "installation_repositories" && action.data.action === "removed") {
      const revoked = InstallationRepositories.safeParse(payload)

      if (!revoked.success) return { status: "invalid-payload" }

      return {
        status: "accepted",
        event: {
          kind: "revocation",
          deliveryId,
          installationId: revoked.data.installation.id,
          repositoryIds: revoked.data.repositories_removed.map(({ id }) => id),
        },
      }
    }

    if (event === "repository" && action.data.action === "transferred") {
      const revoked = RepositoryTransfer.safeParse(payload)

      if (!revoked.success) return { status: "invalid-payload" }

      return {
        status: "accepted",
        event: {
          kind: "revocation",
          deliveryId,
          installationId: revoked.data.installation.id,
          repositoryIds: [revoked.data.repository.id],
        },
      }
    }

    if (
      event === "installation" &&
      (action.data.action === "deleted" || action.data.action === "suspend")
    ) {
      const revoked = Installation.safeParse(payload)

      if (!revoked.success) return { status: "invalid-payload" }

      return {
        status: "accepted",
        event: {
          kind: "revocation",
          deliveryId,
          installationId: revoked.data.installation.id,
          repositoryIds: null,
        },
      }
    }
  }

  return { status: "ignored" }
}
