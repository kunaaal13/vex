import assert from "node:assert/strict"
import { createHash, createHmac, generateKeyPairSync } from "node:crypto"
import { mkdtemp } from "node:fs/promises"
import { join } from "node:path"

import { ProjectId } from "@vex/core/projects/schema"
import { NEXT_PROJECT_ID } from "@vex/server/database/user-hub"
import { type Request as RuntimeRequest, Response as RuntimeResponse } from "miniflare"
import { z } from "zod"

import { callSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker, tokenHash } from "./worker-harness"

const OWNER = "github_fixture_owner"
const OTHER_USER = "github_fixture_other"
const OTHER_TOKEN = "github-session-other-0123456789abcdefghijkl"
const SECOND_OWNER_TOKEN = "github-session-owner-0123456789abcdefghijkl"
const REPOSITORY = "fixture/repo"
const REPOSITORY_ID = 101
const INSTALLATION_ID = 91
const APP_ID = 81
const APP_SLUG = "vex-runtime-fixture"
const APP_CLIENT_ID = "fixture_github_client_id"
const APP_CLIENT_SECRET = "fixture_github_client_secret"
const OAUTH_TOKEN = "ghu_fixture_never_a_credential"
const INSTALLATION_TOKEN = "ghs_fixture_never_a_credential"
const MODEL_KEY = "fixture_opencode_key"
const PR_NUMBER = 12
const CHECK_ID = 142
const WORKFLOW_ID = 173
const WORKFLOW = "Verify and release"
const HEAD_SHA = "a".repeat(40)
const BASE_SHA = "b".repeat(40)
const REVIEW_BASE_SHA = "c".repeat(40)
const NEXT_BASE_SHA = "d".repeat(40)
const STALE_HEAD_SHA = "e".repeat(40)
const CI_WORKFLOW_NAME = "workflow-title-must-stay-private"
const CI_NATIVE_OUTPUT = "native-output-must-stay-private"
const DELIVERY = "runtime-github-delivery"
const SIGNING_SECRET = "fixture-github-webhook-secret"
const FILE = "fixture.ts"
const PATCH = "@@ -1 +1 @@\n-export const result = 1\n+export const result = 0"
const TRUSTED_INSTRUCTIONS = "Preserve supported behavior in this repository."

const Run = z.object({
  id: z.string(),
  pullNumber: z.literal(PR_NUMBER),
  headSha: z.literal(HEAD_SHA),
  status: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  summary: z.string().nullable(),
})

const Connection = z.object({
  owner: z.literal("fixture"),
  name: z.literal("repo"),
  defaultBranch: z.literal("main"),
})

const CiRun = z.object({
  runId: z.int().positive(),
  attempt: z.int().positive(),
  name: z.string(),
  headSha: z.string(),
  status: z.enum(["queued", "in_progress", "completed"]),
  conclusion: z.string().nullable(),
  updatedAt: z.int().positive(),
})

const ProjectView = z.object({
  available: z.literal(true),
  connection: Connection.nullable(),
  runs: z.array(Run),
  ciRuns: z.array(CiRun),
})

const CheckPublication = z.object({
  name: z.literal("Vex PR review"),
  head_sha: z.literal(HEAD_SHA),
  status: z.literal("in_progress"),
  external_id: z.string().min(1),
})

type Runtime = Awaited<ReturnType<typeof startWorker>>

interface FixtureHeaders {
  Authorization: string
  Origin: string
}

async function seedProject({ mf, worker, db }: Runtime) {
  const [token, otherToken] = await Promise.all([
    seedOwnerSession(db, { userId: OWNER, email: FIXTURE.email, token: FIXTURE.token }),
    seedOwnerSession(db, {
      userId: OTHER_USER,
      email: "github-other@example.test",
      token: OTHER_TOKEN,
    }),
  ])
  const alternateSession = await db
    .prepare(
      `INSERT INTO workos_sessions
       (token_hash, user_id, workos_session_id, sealed_session, access_expires_at, expires_at)
       SELECT ?, user_id, 'github_fixture_second_session', sealed_session, access_expires_at, expires_at
       FROM workos_sessions WHERE token_hash = ?`,
    )
    .bind(await tokenHash(SECOND_OWNER_TOKEN), await tokenHash(token))
    .run()

  assert.equal(alternateSession.meta.changes, 1)
  const headers = { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin }
  const otherHeaders = { Authorization: `Bearer ${otherToken}`, Origin: FIXTURE.origin }
  const roster = await worker.fetch(`${FIXTURE.origin}/api/v1/projects`, { headers })

  assert.equal(roster.status, 200)
  await roster.text()
  const projectId = await seedProjectRow(mf, "/home/fixture/repo")
  const url = projectPath(projectId)

  return { headers, otherHeaders, projectId, token, otherToken, url }
}

function projectPath(projectId: number) {
  return `${FIXTURE.origin}/api/v1/projects/${projectId}/github`
}

async function seedProjectRow(mf: Runtime["mf"], path: string) {
  const hub = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", { name: OWNER })
  const [project] = await hub.exec(
    `INSERT INTO projects (id, name, runner_id, path, default_branch, branch_prefix, bot_ids, created_at)
     VALUES (${NEXT_PROJECT_ID}, 'GitHub fixture', 'fixture-runner', ?, 'main', 'vex/', '[]', ?)
     RETURNING id`,
    path,
    Date.now(),
  )

  return ProjectId.parse(project?.id)
}

function deliveryHeaders(body: string, delivery: string, secret: string, event: string) {
  return {
    "Content-Type": "application/json",
    "X-GitHub-Event": event,
    "X-GitHub-Delivery": delivery,
    "X-Hub-Signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
  }
}

function pullRequestDelivery(
  installationId: number,
  action: "opened" | "ready_for_review" = "opened",
) {
  return JSON.stringify({
    action,
    number: PR_NUMBER,
    installation: { id: installationId },
    repository: { id: REPOSITORY_ID, full_name: REPOSITORY },
    pull_request: {
      number: PR_NUMBER,
      state: "open",
      draft: false,
      base: { sha: BASE_SHA, ref: "main", repo: { id: REPOSITORY_ID } },
      head: { sha: HEAD_SHA, repo: { id: REPOSITORY_ID } },
    },
  })
}

async function sendDelivery(
  worker: Runtime["worker"],
  body: string,
  delivery: string,
  secret = SIGNING_SECRET,
  event = "pull_request",
) {
  return worker.fetch(`${FIXTURE.origin}/hooks/github/app`, {
    method: "POST",
    headers: deliveryHeaders(body, delivery, secret, event),
    body,
  })
}

async function checkUnconfiguredGithub(directory: string) {
  const runtime = await startWorker(directory)
  const { worker, mf, outbound, backgroundErrors } = runtime

  try {
    const { headers, otherHeaders, url } = await seedProject(runtime)
    const input = JSON.stringify({ repository: REPOSITORY })
    const connect = (authorization: string) =>
      worker.fetch(url, {
        method: "POST",
        headers: {
          Authorization: authorization,
          Origin: FIXTURE.origin,
          "Content-Type": "application/json",
        },
        body: input,
        redirect: "manual",
      })
    const anonymous = await worker.fetch(url, { redirect: "manual" })

    assert.equal(anonymous.status, 401)
    await anonymous.text()
    const foreign = await worker.fetch(url, { headers: otherHeaders, redirect: "manual" })

    assert.equal(foreign.status, 404)
    await foreign.text()
    const unauthorizedConnect = await connect(otherHeaders.Authorization)

    assert.equal(unauthorizedConnect.status, 404)
    await unauthorizedConnect.text()
    const disconnected = await worker.fetch(url, { headers, redirect: "manual" })

    assert.equal(disconnected.status, 200)
    z.object({
      available: z.literal(false),
      connection: z.null(),
      runs: z.tuple([]),
      ciRuns: z.tuple([]),
    }).parse(await disconnected.json())
    const unavailable = await connect(headers.Authorization)

    assert.equal(unavailable.status, 503)
    await unavailable.text()
    const callback = await worker.fetch(
      `${FIXTURE.origin}/api/github/callback?installation_id=${INSTALLATION_ID}&code=untrusted&state=untrusted`,
      { redirect: "manual" },
    )

    assert.equal(callback.status, 401)
    await callback.text()
    const hook = await sendDelivery(worker, pullRequestDelivery(INSTALLATION_ID), DELIVERY)

    assert.equal(hook.status, 404)
    await hook.text()
    assert.deepEqual(outbound, [])
    assert.deepEqual(backgroundErrors, [])
    console.log("PASS project GitHub automation rejects absent configuration and foreign accounts")
  } finally {
    await mf.dispose()
  }
}

function githubProviderFixture() {
  const repository = {
    id: REPOSITORY_ID,
    name: "repo",
    full_name: REPOSITORY,
    owner: { login: "fixture" },
    default_branch: "main",
    permissions: { admin: true },
  }
  const exchanges: { code: string; verifier: string }[] = []
  const received: string[] = []
  const specialists: string[] = []
  const prompts: string[] = []
  const checks: string[] = []
  const reviews: string[] = []
  let remoteCheck: z.infer<typeof CheckPublication> | null = null
  let publishedReview: string | null = null
  let reviewRateLimited = true
  let completionRateLimited = true
  let modelAvailable = false
  let liveBaseSha = BASE_SHA
  let holdDraftRead: (() => Promise<void>) | null = null
  const reviewPath = `/repos/${REPOSITORY}/pulls/${PR_NUMBER}`
  const reviewsPath = `${reviewPath}/reviews`
  const checksPath = `/repos/${REPOSITORY}/check-runs`

  return {
    exchanges,
    received,
    specialists,
    prompts,
    checks,
    reviews,
    setRepositoryAdmin(admin: boolean) {
      repository.permissions.admin = admin
    },
    restoreModel() {
      modelAvailable = true
    },
    advanceBase(baseSha: string) {
      liveBaseSha = baseSha
    },
    delayDraftRead() {
      const entered = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()

      holdDraftRead = async () => {
        entered.resolve()
        await released.promise
      }

      return { entered: entered.promise, release: released.resolve }
    },
    async respond(request: RuntimeRequest) {
      const url = new URL(request.url)
      const authorization = request.headers.get("Authorization")
      const endpoint = url.pathname

      if (url.origin === "https://github.com" && endpoint === "/login/oauth/access_token") {
        assert.equal(request.method, "POST")
        const input = z
          .object({
            client_id: z.literal(APP_CLIENT_ID),
            client_secret: z.literal(APP_CLIENT_SECRET),
            code: z.literal("fixture-oauth-code"),
            code_verifier: z.string().min(43).max(128),
            redirect_uri: z.literal(`${FIXTURE.origin}/api/github/callback`),
          })
          .parse(await request.json())

        exchanges.push({ code: input.code, verifier: input.code_verifier })

        return RuntimeResponse.json({ access_token: OAUTH_TOKEN, token_type: "bearer" })
      }

      if (url.origin === "https://opencode.ai") {
        assert.equal(endpoint, "/inference/go/openai/v1/chat/completions")
        assert.equal(request.method, "POST")
        assert.equal(authorization, `Bearer ${MODEL_KEY}`)
        const input = z
          .object({
            model: z.literal("hy4-flash-free"),
            messages: z.array(z.object({ role: z.string(), content: z.json() })),
          })
          .parse(await request.json())
        const system = z
          .string()
          .parse(input.messages.find(({ role }) => role === "system")?.content)
        const user = z.string().parse(input.messages.find(({ role }) => role === "user")?.content)

        assert.ok(user.includes(HEAD_SHA))
        assert.ok(user.includes(TRUSTED_INSTRUCTIONS))
        assert.ok(user.includes("+export const result = 0"))
        assert.doesNotMatch(
          user + system,
          /workflow-title-must-stay-private|native-output-must-stay-private/,
        )
        assert.ok(!user.includes(STALE_HEAD_SHA))
        specialists.push(system)
        prompts.push(user)

        if (!modelAvailable)
          return RuntimeResponse.json({ error: { message: "Fixture rate limit" } }, { status: 429 })

        return RuntimeResponse.json({
          id: "fixture-review",
          model: input.model,
          created: 1,
          object: "chat.completion",
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify({
                  findings: [
                    {
                      path: FILE,
                      line: 1,
                      side: "RIGHT",
                      severity: "medium",
                      title: "Preserve the previous result",
                      body: "Keep the supported result at 1.",
                      evidence: "const result = 0",
                    },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 },
        })
      }

      if (url.origin !== "https://api.github.com") return null

      received.push(`${request.method} ${endpoint}`)

      if (endpoint === "/user/installations") {
        assert.equal(authorization, `Bearer ${OAUTH_TOKEN}`)

        return RuntimeResponse.json({
          total_count: 1,
          installations: [{ id: INSTALLATION_ID, app_id: APP_ID, suspended_at: null }],
        })
      }

      if (endpoint === `/user/installations/${INSTALLATION_ID}/repositories`) {
        assert.equal(authorization, `Bearer ${OAUTH_TOKEN}`)

        return RuntimeResponse.json({ total_count: 1, repositories: [repository] })
      }

      if (endpoint === `/app/installations/${INSTALLATION_ID}/access_tokens`) {
        assert.equal(request.method, "POST")
        assert.match(authorization ?? "", /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
        z.object({ repository_ids: z.tuple([z.literal(REPOSITORY_ID)]) }).parse(
          await request.json(),
        )

        return RuntimeResponse.json({ token: INSTALLATION_TOKEN }, { status: 201 })
      }

      if (endpoint === "/installation/repositories") {
        assert.equal(authorization, `Bearer ${INSTALLATION_TOKEN}`)

        return RuntimeResponse.json({ total_count: 1, repositories: [repository] })
      }

      assert.equal(authorization, `Bearer ${INSTALLATION_TOKEN}`)

      if (endpoint === reviewPath) {
        const draftRead = holdDraftRead
        const baseSha = liveBaseSha

        holdDraftRead = null

        if (draftRead) await draftRead()

        return RuntimeResponse.json({
          number: PR_NUMBER,
          title: "Review this fixture",
          body: null,
          state: "open",
          draft: Boolean(draftRead),
          changed_files: 1,
          base: { sha: baseSha, ref: "main", repo: { id: REPOSITORY_ID } },
          head: { sha: HEAD_SHA },
        })
      }

      if (endpoint === `${reviewPath}/files`) {
        return RuntimeResponse.json([{ filename: FILE, patch: PATCH }])
      }

      if (endpoint.startsWith(`/repos/${REPOSITORY}/contents/`)) {
        assert.equal(url.searchParams.get("ref"), liveBaseSha)

        if (endpoint.endsWith("/AGENTS.md")) return new RuntimeResponse(TRUSTED_INSTRUCTIONS)

        return new RuntimeResponse(null, { status: 404 })
      }

      if (endpoint === `${checksPath}/${CHECK_ID}`) {
        if (request.method === "GET") {
          assert.ok(remoteCheck)

          return RuntimeResponse.json({ ...remoteCheck, id: CHECK_ID, app: { id: APP_ID } })
        }

        assert.equal(request.method, "PATCH")
        const completion = z
          .object({ status: z.literal("completed"), conclusion: z.literal("neutral") })
          .parse(await request.json())

        if (completionRateLimited) {
          completionRateLimited = false

          return new RuntimeResponse(null, { status: 429, headers: { "Retry-After": "300" } })
        }

        checks.push(completion.status)

        return RuntimeResponse.json({ id: CHECK_ID, status: completion.status })
      }

      if (endpoint === checksPath) {
        assert.equal(request.method, "POST")
        const check = CheckPublication.parse(await request.json())

        remoteCheck = check
        checks.push(check.status)

        return RuntimeResponse.json({ id: CHECK_ID, status: check.status }, { status: 201 })
      }

      if (endpoint === `/repos/${REPOSITORY}/commits/${HEAD_SHA}/check-runs`) {
        assert.equal(request.method, "GET")

        return RuntimeResponse.json({ total_count: 0, check_runs: [] })
      }

      if (endpoint === reviewsPath) {
        if (request.method === "GET") {
          const existing = publishedReview
            ? [
                {
                  id: 211,
                  commit_id: HEAD_SHA,
                  body: publishedReview,
                  user: { login: `${APP_SLUG}[bot]` },
                },
              ]
            : []

          return RuntimeResponse.json(existing)
        }

        assert.equal(request.method, "POST")
        const review = z
          .object({
            commit_id: z.literal(HEAD_SHA),
            event: z.literal("COMMENT"),
            body: z.string().min(1),
            comments: z.tuple([z.object({ path: z.literal(FILE), body: z.string().min(1) })]),
          })
          .parse(await request.json())

        assert.match(review.comments[0].body, /Preserve the previous result/)

        if (reviewRateLimited) {
          reviewRateLimited = false

          return new RuntimeResponse(null, { status: 403, headers: { "Retry-After": "300" } })
        }

        reviews.push(review.commit_id)
        publishedReview = review.body

        // GitHub accepted the write but Vex could not see the confirmation.
        return new RuntimeResponse(null, { status: 503 })
      }

      return null
    },
  }
}

async function openProjectHub(worker: Runtime["worker"], headers: FixtureHeaders) {
  const response = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${OWNER}`, {
    headers: { ...headers, Upgrade: "websocket" },
  })

  assert.equal(response.status, 101)
  const socket = response.webSocket

  assert.ok(socket)
  socket.accept()

  return socket
}

async function saveReviewKey(worker: Runtime["worker"], headers: FixtureHeaders) {
  const socket = await openProjectHub(worker, headers)

  try {
    const saved = await callSocket(socket, "github-fixture-key", "setApiKey", [
      { provider: "opencode-go", key: MODEL_KEY },
    ])

    assert.equal(saved.success, true, saved.error ?? "The fixture key could not be saved")
  } finally {
    socket.close()
  }
}

async function readProject(worker: Runtime["worker"], url: string, headers: FixtureHeaders) {
  const response = await worker.fetch(url, { headers: { ...headers }, redirect: "manual" })

  assert.equal(response.status, 200)

  return ProjectView.parse(await response.json())
}

async function deleteLinkedProject(
  runtime: Runtime,
  project: Awaited<ReturnType<typeof seedProject>>,
) {
  const { mf, worker, db } = runtime
  const { headers, projectId, url } = project
  const socket = await openProjectHub(worker, headers)

  try {
    const deleted = await callSocket(socket, "github-fixture-delete", "deleteProject", [
      { projectId },
    ])

    assert.equal(deleted.success, true, deleted.error ?? "Could not delete the linked project")
  } finally {
    socket.close()
  }

  const oldProject = await worker.fetch(url, { headers, redirect: "manual" })

  assert.equal(oldProject.status, 404)
  await oldProject.text()
  const connectionCount = await db
    .prepare(
      "SELECT COUNT(*) AS count FROM github_project_connections WHERE user_id = ? AND project_id = ?",
    )
    .bind(OWNER, projectId)
    .first("count")

  assert.equal(connectionCount, 0)
  const replacement = await seedProjectRow(mf, "/home/fixture/replacement")

  assert.ok(replacement > projectId)
  assert.equal((await readProject(worker, projectPath(replacement), headers)).connection, null)
}

interface WorkflowDelivery {
  action: "requested" | "completed"
  attempt: number
  updatedAt: string
}

async function reportWorkflow(worker: Runtime["worker"], delivery: WorkflowDelivery) {
  const { action, attempt, updatedAt } = delivery
  const body = JSON.stringify({
    action,
    installation: { id: INSTALLATION_ID },
    repository: { id: REPOSITORY_ID },
    workflow_run: {
      id: WORKFLOW_ID,
      run_attempt: attempt,
      name: WORKFLOW,
      repository: { id: REPOSITORY_ID },
      head_sha: HEAD_SHA,
      status: action === "completed" ? "completed" : "queued",
      conclusion: action === "completed" ? "success" : null,
      updated_at: updatedAt,
    },
  })
  const reply = await sendDelivery(
    worker,
    body,
    `${DELIVERY}-workflow-${attempt}-${action}`,
    SIGNING_SECRET,
    "workflow_run",
  )

  assert.equal(reply.status, 200)
  await reply.text()
}

async function checkWorkflowProgress(
  worker: Runtime["worker"],
  url: string,
  headers: FixtureHeaders,
) {
  const completedAt = "2026-11-20T18:00:00Z"

  await reportWorkflow(worker, { action: "completed", attempt: 1, updatedAt: completedAt })
  const finished = await readProject(worker, url, headers)

  assert.deepEqual(finished.ciRuns, [
    {
      runId: WORKFLOW_ID,
      attempt: 1,
      name: WORKFLOW,
      headSha: HEAD_SHA,
      status: "completed",
      conclusion: "success",
      updatedAt: Date.parse(completedAt),
    },
  ])
  await reportWorkflow(worker, {
    action: "requested",
    attempt: 1,
    updatedAt: "2026-11-20T18:01:00Z",
  })
  const late = await readProject(worker, url, headers)

  assert.deepEqual(late.ciRuns, finished.ciRuns)
  await reportWorkflow(worker, {
    action: "requested",
    attempt: 2,
    updatedAt: "2026-11-20T18:02:00Z",
  })
  const rerun = await readProject(worker, url, headers)

  assert.equal(rerun.ciRuns.length, 1)
  assert.equal(rerun.ciRuns[0]?.attempt, 2)
  assert.equal(rerun.ciRuns[0]?.status, "queued")
  assert.equal(rerun.ciRuns[0]?.conclusion, null)
}

async function seedReviewCiEvidence(db: Runtime["db"]) {
  const connection = z
    .uuid()
    .parse(
      await db
        .prepare("SELECT id FROM github_project_connections WHERE user_id = ?")
        .bind(OWNER)
        .first("id"),
    )
  const foreignConnection = crypto.randomUUID()
  const now = Date.now()
  const workflow = `
    INSERT INTO github_workflow_runs
      (connection_id, run_id, attempt, name, head_sha, status, conclusion, updated_at)
    VALUES (?, ?, 1, ?, ?, 'completed', ?, ?)
  `
  const nativeJob = `
    INSERT INTO github_ci_jobs
      (id, connection_id, runner_id, pull_number, head_sha, status, exit_code, output,
       created_at, updated_at, published_at)
    VALUES (?, ?, 'fixture-runner', ?, ?, 'completed', ?, ?, ?, ?, ?)
  `

  await db.batch([
    db
      .prepare(`
      INSERT INTO github_project_connections
        (id, user_id, project_id, installation_id, repository_id, owner, name, default_branch, created_at)
      VALUES (?, ?, 1, ?, ?, 'foreign', 'repo', 'main', ?)
    `)
      .bind(foreignConnection, OTHER_USER, INSTALLATION_ID + 1, REPOSITORY_ID + 1, now),
    db
      .prepare(workflow)
      .bind(connection, WORKFLOW_ID + 1, CI_WORKFLOW_NAME, HEAD_SHA, "success", now),
    db
      .prepare(workflow)
      .bind(connection, WORKFLOW_ID + 2, CI_WORKFLOW_NAME, HEAD_SHA, "failure", now),
    db
      .prepare(workflow)
      .bind(connection, WORKFLOW_ID + 3, CI_WORKFLOW_NAME, STALE_HEAD_SHA, "failure", now),
    db
      .prepare(workflow)
      .bind(foreignConnection, WORKFLOW_ID + 4, CI_WORKFLOW_NAME, HEAD_SHA, "failure", now),
    ...[
      { connection, pullNumber: PR_NUMBER, sha: HEAD_SHA, exitCode: 0 },
      { connection, pullNumber: PR_NUMBER, sha: STALE_HEAD_SHA, exitCode: 17 },
      { connection: foreignConnection, pullNumber: PR_NUMBER, sha: HEAD_SHA, exitCode: 17 },
      { connection, pullNumber: PR_NUMBER + 1, sha: HEAD_SHA, exitCode: 17 },
    ].map((job, index) => {
      const updatedAt = now + index

      return db
        .prepare(nativeJob)
        .bind(
          crypto.randomUUID(),
          job.connection,
          job.pullNumber,
          job.sha,
          job.exitCode,
          CI_NATIVE_OUTPUT,
          updatedAt,
          updatedAt,
          updatedAt,
        )
    }),
  ])
}

function checkReviewCiEvidence(prompts: readonly string[]) {
  const Prompt = z.object({
    ciEvidence: z.strictObject({
      nativeCi: z.literal("passed"),
      githubActions: z.strictObject({ passed: z.literal(1), failed: z.literal(1) }),
    }),
  })

  assert.equal(prompts.length, 3)

  for (const prompt of prompts) Prompt.parse(JSON.parse(prompt))
}

interface AuthorizationFixtureOptions {
  install: boolean
  outcome: "connected" | "failed"
}

async function authorizeProject(
  worker: Runtime["worker"],
  project: Awaited<ReturnType<typeof seedProject>>,
  github: ReturnType<typeof githubProviderFixture>,
  options: AuthorizationFixtureOptions = { install: true, outcome: "connected" },
) {
  const { headers, otherToken, projectId, token, url } = project
  const before = github.exchanges.length
  const firstRequest = github.received.length
  const started = await worker.fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ repository: REPOSITORY, install: options.install }),
    redirect: "manual",
  })

  assert.equal(started.status, 200)
  assert.equal(github.received.length, firstRequest)
  assert.equal(github.exchanges.length, before)
  const start = new URL(z.object({ url: z.url() }).parse(await started.json()).url)
  const state = z.uuid().parse(start.searchParams.get("state"))
  const callback = new URL("/api/github/callback", FIXTURE.origin)
  let authorization = start

  assert.equal(start.origin, "https://github.com")

  if (options.install) {
    assert.equal(start.pathname, `/apps/${APP_SLUG}/installations/new`)
    callback.searchParams.set("installation_id", String(INSTALLATION_ID))
    callback.searchParams.set("state", state)
    const authorizing = await worker.fetch(callback.href, {
      headers: { Cookie: `vex_session=${token}` },
      redirect: "manual",
    })

    assert.equal(authorizing.status, 302)
    authorization = new URL(z.url().parse(authorizing.headers.get("Location")))
    assert.notEqual(authorization.searchParams.get("state"), state)
    await authorizing.text()
    callback.searchParams.delete("installation_id")
  }

  const challenge = z.string().min(1).parse(authorization.searchParams.get("code_challenge"))
  const authorizationState = z.uuid().parse(authorization.searchParams.get("state"))

  assert.equal(authorization.origin, "https://github.com")
  assert.equal(authorization.pathname, "/login/oauth/authorize")
  assert.equal(authorization.searchParams.get("client_id"), APP_CLIENT_ID)
  assert.equal(authorization.searchParams.get("redirect_uri"), callback.origin + callback.pathname)
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256")
  callback.searchParams.set("state", authorizationState)
  callback.searchParams.set("code", "fixture-oauth-code")
  const complete = (session: string) =>
    worker.fetch(callback.href, {
      headers: { Cookie: `vex_session=${session}` },
      redirect: "manual",
    })
  const foreign = await complete(otherToken)

  assert.equal(foreign.status, 400)
  await foreign.text()
  const otherSession = await complete(SECOND_OWNER_TOKEN)

  assert.equal(otherSession.status, 400)
  await otherSession.text()
  assert.equal(github.received.length, firstRequest)
  assert.equal(github.exchanges.length, before)
  const linked = await complete(token)

  assert.equal(linked.status, 302)
  const location = new URL(z.string().min(1).parse(linked.headers.get("Location")), FIXTURE.origin)

  assert.equal(location.pathname, `/projects/${projectId}`)
  assert.equal(
    location.searchParams.get("github"),
    options.outcome,
    JSON.stringify({ calls: github.received, exchanges: github.exchanges.length }),
  )
  await linked.text()
  const repeated = await complete(token)

  assert.equal(repeated.status, 400)
  await repeated.text()
  assert.equal(github.exchanges.length, before + 1)
  assert.equal(github.exchanges[before]?.code, "fixture-oauth-code")
  assert.equal(
    createHash("sha256")
      .update(github.exchanges[before]?.verifier ?? "")
      .digest("base64url"),
    challenge,
  )
  assert.deepEqual(github.received.slice(firstRequest), [
    "GET /user/installations",
    `GET /user/installations/${INSTALLATION_ID}/repositories`,
  ])
}

async function checkReadyDuringDraftRead(
  worker: Runtime["worker"],
  { url, headers }: Awaited<ReturnType<typeof seedProject>>,
  github: ReturnType<typeof githubProviderFixture>,
) {
  const opened = await sendDelivery(
    worker,
    pullRequestDelivery(INSTALLATION_ID),
    `${DELIVERY}-before-draft`,
  )

  assert.equal(opened.status, 202)
  await opened.text()
  const initial = await readProject(worker, url, headers)
  const [review] = initial.runs

  assert.ok(review)
  const draftRead = github.delayDraftRead()
  const processing = worker.scheduled({ cron: "* * * * *" })

  try {
    await Promise.race([
      draftRead.entered,
      processing.then(() => assert.fail("The Worker did not read the draft")),
    ])
    const ready = await sendDelivery(
      worker,
      pullRequestDelivery(INSTALLATION_ID, "ready_for_review"),
      `${DELIVERY}-ready-during-draft-read`,
    )

    assert.equal(ready.status, 202)
    await ready.text()
  } finally {
    draftRead.release()
  }

  assert.equal((await processing).outcome, "ok")
  const recovered = await readProject(worker, url, headers)

  assert.equal(recovered.runs.length, 1)
  assert.equal(recovered.runs[0]?.id, review.id)
  assert.equal(recovered.runs[0]?.status, "queued")
  assert.deepEqual(github.reviews, [HEAD_SHA])
  assert.deepEqual(github.checks, ["in_progress", "completed"])
  console.log("PASS a ready delivery during a draft read requeues the same run")
}

async function checkConfiguredGithub(directory: string) {
  const github = githubProviderFixture()
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  })
  const runtime = await startWorker(
    directory,
    undefined,
    async (request) => {
      try {
        return await github.respond(request)
      } catch (cause) {
        console.error("GitHub fixture response failed", new URL(request.url).pathname, cause)

        throw cause
      }
    },
    undefined,
    false,
    false,
    false,
    {
      GITHUB_APP_ID: String(APP_ID),
      GITHUB_APP_SLUG: APP_SLUG,
      GITHUB_APP_CLIENT_ID: APP_CLIENT_ID,
      GITHUB_APP_CLIENT_SECRET: APP_CLIENT_SECRET,
      GITHUB_APP_PRIVATE_KEY: privateKey,
      GITHUB_APP_WEBHOOK_SECRET: SIGNING_SECRET,
    },
  )
  const { mf, worker, outbound, backgroundErrors } = runtime

  try {
    const project = await seedProject(runtime)
    const { headers, url } = project

    await authorizeProject(worker, project, github)
    const body = pullRequestDelivery(INSTALLATION_ID)
    const invalid = await sendDelivery(worker, body, DELIVERY, "wrong-fixture-secret")

    assert.equal(invalid.status, 401)
    await invalid.text()
    const unknown = await sendDelivery(worker, pullRequestDelivery(92), DELIVERY)

    assert.equal(unknown.status, 200)
    await unknown.text()
    const linkedProject = await readProject(worker, url, headers)

    assert.ok(linkedProject.connection)
    assert.deepEqual(linkedProject.runs, [])
    console.log(
      "PASS project GitHub installation binds to its owner and rejects foreign deliveries",
    )
    await checkWorkflowProgress(worker, url, headers)
    console.log("PASS GitHub Actions history rejects a status rollback and accepts a new attempt")
    await saveReviewKey(worker, headers)
    await seedReviewCiEvidence(runtime.db)
    const queued = await sendDelivery(worker, body, DELIVERY)

    assert.equal(queued.status, 202)
    await queued.text()
    const duplicate = await sendDelivery(worker, body, `${DELIVERY}-duplicate`)

    assert.equal(duplicate.status, 200)
    await duplicate.text()
    const beforeReview = await readProject(worker, url, headers)

    assert.equal(beforeReview.runs.length, 1)
    assert.equal(beforeReview.runs[0]?.status, "queued")
    assert.deepEqual(github.reviews, [])

    // The target branch moved after delivery, without changing the PR head.
    github.advanceBase(REVIEW_BASE_SHA)
    const rateLimited = await worker.scheduled({ cron: "* * * * *" })

    assert.equal(rateLimited.outcome, "ok")
    const waitingForModel = await readProject(worker, url, headers)
    const [review] = waitingForModel.runs

    assert.ok(review)
    assert.equal(review.status, "queued", "Review should use GitHub's current base")
    assert.deepEqual(github.reviews, [])
    assert.deepEqual(github.checks, ["in_progress"])
    assert.equal(github.specialists.length, 3)
    checkReviewCiEvidence(github.prompts)
    console.log(
      "PASS review specialists receive only typed CI outcomes for the linked pull request head",
    )
    console.log("PASS a queued review follows GitHub's current base for the same head")
    const modelRetry = await runtime.db
      .prepare(
        "UPDATE github_automation_runs SET lease_until = 0 WHERE id = ? AND status = 'queued'",
      )
      .bind(review.id)
      .run()

    assert.equal(modelRetry.meta.changes, 1)
    github.restoreModel()
    console.log("PASS a rate-limited model leaves the pinned review queued for retry")
    const rejected = await worker.scheduled({ cron: "* * * * *" })

    assert.equal(rejected.outcome, "ok")
    assert.deepEqual(github.reviews, [])
    const writeRetry = await runtime.db
      .prepare(
        "UPDATE github_automation_runs SET lease_until = 0 WHERE id = ? AND status = 'queued' AND review_started_at IS NULL AND lease_until > ?",
      )
      .bind(review.id, Date.now() + 240_000)
      .run()

    assert.equal(writeRetry.meta.changes, 1)
    console.log("PASS a confirmed GitHub write rate limit clears only its review intent")
    const processed = await worker.scheduled({ cron: "* * * * *" })

    assert.equal(processed.outcome, "ok")
    const interrupted = await readProject(worker, url, headers)
    const [pending] = interrupted.runs

    assert.equal(interrupted.runs.length, 1)
    assert.equal(pending?.status, "queued")
    assert.deepEqual(github.reviews, [HEAD_SHA])
    assert.ok(pending)

    github.advanceBase(NEXT_BASE_SHA)
    // Advance only the fixture retry deadline. The next tick must recover the existing publication.
    const ready = await runtime.db
      .prepare(
        "UPDATE github_automation_runs SET lease_until = 0 WHERE id = ? AND status = 'queued' AND review_started_at IS NOT NULL",
      )
      .bind(pending.id)
      .run()

    assert.equal(ready.meta.changes, 1)
    const delayedCompletion = await worker.scheduled({ cron: "* * * * *" })

    assert.equal(delayedCompletion.outcome, "ok")
    assert.deepEqual(github.checks, ["in_progress"])
    assert.deepEqual(github.reviews, [HEAD_SHA])
    const completionRetry = await runtime.db
      .prepare(
        "UPDATE github_automation_runs SET lease_until = 0 WHERE id = ? AND status = 'queued' AND review_started_at IS NOT NULL AND lease_until > ?",
      )
      .bind(pending.id, Date.now() + 240_000)
      .run()

    assert.equal(completionRetry.meta.changes, 1)
    const reconciled = await worker.scheduled({ cron: "* * * * *" })

    assert.equal(reconciled.outcome, "ok")
    const finished = await readProject(worker, url, headers)

    assert.equal(finished.runs.length, 1)
    assert.equal(
      finished.runs[0]?.status,
      "completed",
      finished.runs[0]?.summary ?? "Expected completed review",
    )
    assert.deepEqual(github.reviews, [HEAD_SHA])
    assert.deepEqual(github.checks, ["in_progress", "completed"])
    assert.equal(new Set(github.specialists).size, 3)
    assert.equal(github.specialists.length, 6)
    const removed = await sendDelivery(
      worker,
      JSON.stringify({
        action: "removed",
        installation: { id: INSTALLATION_ID },
        repositories_removed: [{ id: REPOSITORY_ID }],
      }),
      `${DELIVERY}-revoked`,
      SIGNING_SECRET,
      "installation_repositories",
    )

    assert.equal(removed.status, 200)
    await removed.text()
    const revoked = await readProject(worker, url, headers)

    assert.equal(revoked.connection, null)
    const afterRevocation = await sendDelivery(worker, body, `${DELIVERY}-after-revocation`)

    assert.equal(afterRevocation.status, 200)
    await afterRevocation.text()
    assert.deepEqual(github.reviews, [HEAD_SHA])
    console.log("PASS one GitHub review and check per PR head, recovered after a lost confirmation")
    github.setRepositoryAdmin(false)
    await authorizeProject(worker, project, github, { install: false, outcome: "failed" })
    const refused = await readProject(worker, url, headers)

    assert.equal(refused.connection, null)
    github.setRepositoryAdmin(true)
    await authorizeProject(worker, project, github, {
      install: false,
      outcome: "connected",
    })
    const reconnected = await readProject(worker, url, headers)

    assert.ok(reconnected.connection)
    console.log(
      "PASS direct GitHub OAuth checks repository access only after the user authorizes it",
    )
    await checkReadyDuringDraftRead(worker, project, github)
    await deleteLinkedProject(runtime, project)
    assert.deepEqual(outbound, [])
    assert.deepEqual(backgroundErrors, [])
    console.log(
      "PASS deleting a project removes its GitHub grant and the next project has a new id",
    )
  } finally {
    await mf.dispose()
  }
}

/** Drives GitHub automation through the real Worker with a synthetic installation and API. */
export async function checkGitHubAutomation(directory: string) {
  await checkUnconfiguredGithub(await mkdtemp(join(directory, "unconfigured-")))
  await checkConfiguredGithub(await mkdtemp(join(directory, "configured-")))
}
