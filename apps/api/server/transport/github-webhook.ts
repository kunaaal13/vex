import { GitHubCiStore } from "@vex/server/github-automation/ci-store"
import { parseGitHubEvent } from "@vex/server/github-automation/event"
import { GitHubAutomationStore } from "@vex/server/github-automation/store"
import { isDisabled } from "@vex/server/usage/monthly-turns"

import { githubApp } from "../github-config"
import { readBody } from "./read-body"

const MAX_DELIVERY = 256 * 1024

/** Receives GitHub App deliveries without starting code execution in the request. */
export async function githubWebhook(request: Request, env: Env) {
  const settings = githubApp(env)

  if (!settings) return new Response("Not found", { status: 404 })

  if (request.method !== "POST") return new Response("Use POST", { status: 405 })

  if (Number(request.headers.get("Content-Length") ?? "0") > MAX_DELIVERY)
    return new Response("Body too large", { status: 413 })

  const body = await readBody(request.body, MAX_DELIVERY)

  if (!body) return new Response("Body too large", { status: 413 })

  const result = await parseGitHubEvent({
    headers: request.headers,
    body,
    secret: settings.webhookSecret,
  })

  if (result.status === "invalid-signature")
    return new Response("Invalid signature", { status: 401 })

  if (result.status === "invalid-payload") return new Response("Invalid delivery", { status: 400 })

  if (result.status !== "accepted") return new Response("Ignored")

  const store = new GitHubAutomationStore(env.DB)
  const { event } = result

  if (event.kind === "revocation") {
    await store.revoke(event.installationId, event.repositoryIds)

    return new Response("Accepted")
  }

  if (event.kind !== "pull_request" && event.kind !== "workflow_run") return new Response("Ignored")

  const connection = await store.routedConnection(event)

  if (!connection) return new Response("Ignored")

  const disabled = await isDisabled(env, connection.userId)

  if (disabled) return new Response("Ignored")

  const projects = await env.USER_HUB.getByName(connection.userId).listProjects()
  const active = projects.some(
    (project) => project.id === connection.projectId && !project.archived,
  )

  if (!active) return new Response("Ignored")

  if (event.kind === "workflow_run") {
    await store.recordWorkflow({
      connectionId: connection.id,
      runId: event.runId,
      attempt: event.attempt,
      name: event.name,
      headSha: event.headSha,
      status: event.status,
      conclusion: event.conclusion,
      updatedAt: event.updatedAt,
    })

    return new Response("Accepted")
  }

  if (event.draft || event.action === "closed" || event.action === "converted_to_draft")
    return new Response("Ignored")

  const reconsider =
    event.action === "reopened" || event.action === "ready_for_review" || event.action === "edited"
  const id = await store.enqueue(
    {
      connectionId: connection.id,
      pullNumber: event.pullNumber,
      headSha: event.headSha,
      baseSha: event.baseSha,
    },
    reconsider,
  )

  if (connection.ciRunnerId && event.headRepositoryId === connection.repositoryId) {
    await new GitHubCiStore(env.DB).enqueue(connection, {
      pullNumber: event.pullNumber,
      headSha: event.headSha,
    })
  }

  return id ? new Response("Queued", { status: 202 }) : new Response("Already queued")
}
