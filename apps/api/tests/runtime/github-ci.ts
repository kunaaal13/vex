import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash, createHmac, generateKeyPairSync } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { gzipSync } from "node:zlib"

import { ProjectId } from "@vex/core/projects/schema"
import type { JsonValue } from "@vex/core/utils/json"
import { NEXT_PROJECT_ID } from "@vex/server/database/user-hub"
import { type Request as RuntimeRequest, Response as RuntimeResponse } from "miniflare"
import { z } from "zod"

import { callSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

const USER = "github_ci_fixture_owner"
const REPOSITORY = "fixture/ci-repo"
const INSTALLATION_ID = 91
const REPOSITORY_ID = 281
const APP_ID = 81
const CHECK_ID = 481
const PULL = 12
const SCOPED_PULL = 13
const REVOKED_PULL = 14
const ARCHIVED_PULL = 15
const HEAD = "a".repeat(40)
const BASE = "b".repeat(40)
const SIGNING_SECRET = "fixture-ci-webhook-secret"
const SOURCE_TOKEN = "ghs_fixture_ci_source"
const PULL_TOKEN = "ghs_fixture_ci_pull"
const CHECK_TOKEN = "ghs_fixture_ci_check"
const JOB_LOG = "private-ci-fixture-log-never-for-github"
const ARCHIVE_URL = `https://codeload.github.com/${REPOSITORY}/legacy.tar.gz/${HEAD}?token=fixture-download`
const CI_CHECK_PATH = `/repos/${REPOSITORY}/check-runs`
const RETRY_AFTER_SECONDS = 300

type Runtime = Awaited<ReturnType<typeof startWorker>>

interface RequestOptions {
  method?: string
  headers?: Record<string, string>
  body?: JsonValue
}

function request(worker: Runtime["worker"], path: string, options: RequestOptions = {}) {
  const { method = "GET", headers = {}, body } = options

  return worker.fetch(`${FIXTURE.origin}${path}`, {
    method,
    headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
    redirect: "manual",
  })
}

async function pairRunner(worker: Runtime["worker"], token: string, name: string) {
  const connected = await request(worker, `/agents/user-hub/${USER}`, {
    headers: { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin, Upgrade: "websocket" },
  })
  const socket = connected.webSocket

  assert.equal(connected.status, 101)
  assert.ok(socket)
  socket.accept()

  try {
    const pairing = await callSocket(socket, `ci-fixture-pair-${name}`, "createRunnerPairing")

    assert.equal(pairing.success, true, pairing.error ?? "The runner pairing token was not issued")
    const { pairToken } = z.object({ pairToken: z.string() }).parse(pairing.result)
    const paired = await request(worker, "/runner/pair", {
      method: "POST",
      body: { pairToken, name },
    })

    assert.equal(paired.status, 200)
    const credentials = z
      .object({ userId: z.literal(USER), runnerId: z.string(), secret: z.string() })
      .parse(await paired.json())

    return {
      id: credentials.runnerId,
      authorization: `Bearer ${credentials.userId}.${credentials.runnerId}.${credentials.secret}`,
    }
  } finally {
    socket.close()
  }
}

async function seedLinkedProject(runtime: Runtime, token: string, runnerId: string) {
  const { worker, mf, db } = runtime
  const roster = await request(worker, "/api/v1/projects", {
    headers: { Authorization: `Bearer ${token}` },
  })

  assert.equal(roster.status, 200)
  await roster.text()
  const hub = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", { name: USER })
  const [project] = await hub.exec(
    `INSERT INTO projects (id, name, runner_id, path, default_branch, branch_prefix, bot_ids, created_at)
     VALUES (${NEXT_PROJECT_ID}, 'CI fixture', ?, '/home/fixture/ci-repo', 'main', 'vex/', '[]', ?)
     RETURNING id`,
    runnerId,
    Date.now(),
  )
  const projectId = ProjectId.parse(project?.id)
  const now = Date.now()
  const connectionId = crypto.randomUUID()

  // Installation and advisory review each have their own real Worker fixtures.
  await db.batch([
    db
      .prepare(`INSERT INTO github_project_connections
      (id, user_id, project_id, installation_id, repository_id, owner, name, default_branch, created_at)
      VALUES (?, ?, ?, ?, ?, 'fixture', 'ci-repo', 'main', ?)`)
      .bind(connectionId, USER, projectId, INSTALLATION_ID, REPOSITORY_ID, now),
    db
      .prepare(`INSERT INTO github_automation_runs
      (id, connection_id, pull_number, head_sha, base_sha, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'completed', ?, ?)`)
      .bind(crypto.randomUUID(), connectionId, PULL, HEAD, BASE, now, now),
  ])

  return projectId
}

async function makeArchive(directory: string) {
  const root = join(directory, "fixture-ci-source")
  const prefix = `fixture-ci-repo-${HEAD.slice(0, 7)}`

  await mkdir(join(root, prefix), { recursive: true })
  await writeFile(join(root, prefix, "README.md"), "Vex native CI runtime fixture\n")
  const tar = execFileSync("/usr/bin/tar", ["--format=ustar", "-cf", "-", "-C", root, prefix])

  return {
    tar: Uint8Array.from(tar),
    gzip: Uint8Array.from(gzipSync(tar)),
    sha256: createHash("sha256").update(tar).digest("hex"),
  }
}

const Check = z.object({
  name: z.literal("Vex CI"),
  head_sha: z.literal(HEAD),
  external_id: z.uuid(),
  status: z.literal("completed"),
  conclusion: z.literal("success"),
  output: z.object({ title: z.string(), summary: z.string() }),
})

function githubProvider(gzip: Uint8Array<ArrayBuffer>) {
  const checks: z.infer<typeof Check>[] = []
  const fetched: string[] = []
  const publication = { postAttempts: 0, rejectedReads: 0 }
  let currentBase = BASE
  let pauseNextArchive: (() => Promise<void>) | null = null
  const repository = {
    id: REPOSITORY_ID,
    owner: { login: "fixture" },
    name: "ci-repo",
    default_branch: "main",
  }

  async function respond(incoming: RuntimeRequest) {
    const url = new URL(incoming.url)
    const authorization = incoming.headers.get("Authorization")

    if (url.origin === "https://codeload.github.com") {
      assert.equal(incoming.method, "GET")
      assert.equal(url.href, ARCHIVE_URL)
      assert.equal(authorization, null)
      assert.equal(incoming.headers.get("X-GitHub-Api-Version"), null)
      assert.equal(incoming.headers.get("Accept"), "application/octet-stream")
      fetched.push(url.pathname)
      const pause = pauseNextArchive

      pauseNextArchive = null

      if (pause) await pause()

      return new RuntimeResponse(gzip, { headers: { "Content-Type": "application/gzip" } })
    }

    if (url.origin !== "https://api.github.com") return null

    if (url.pathname === `/app/installations/${INSTALLATION_ID}/access_tokens`) {
      assert.equal(incoming.method, "POST")
      assert.match(authorization ?? "", /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
      const grant = z
        .object({
          repository_ids: z.tuple([z.literal(REPOSITORY_ID)]),
          permissions: z.union([
            z.object({ contents: z.literal("read"), pull_requests: z.literal("read") }).strict(),
            z.object({ pull_requests: z.literal("read") }).strict(),
            z.object({ checks: z.literal("write") }).strict(),
          ]),
        })
        .parse(await incoming.json())
      const permissions = grant.permissions
      let token = PULL_TOKEN

      if ("contents" in permissions) token = SOURCE_TOKEN
      else if ("checks" in permissions) token = CHECK_TOKEN

      return RuntimeResponse.json({ token }, { status: 201 })
    }

    if (url.pathname === "/installation/repositories") {
      assert.ok(
        [SOURCE_TOKEN, PULL_TOKEN, CHECK_TOKEN].some(
          (token) => authorization === `Bearer ${token}`,
        ),
      )

      return RuntimeResponse.json({ total_count: 1, repositories: [repository] })
    }

    const pull = [PULL, SCOPED_PULL, REVOKED_PULL, ARCHIVED_PULL].find(
      (number) => url.pathname === `/repos/${REPOSITORY}/pulls/${number}`,
    )

    if (pull) {
      assert.ok(
        authorization === `Bearer ${SOURCE_TOKEN}` || authorization === `Bearer ${PULL_TOKEN}`,
      )

      return RuntimeResponse.json({
        number: pull,
        title: "CI fixture",
        body: null,
        state: "open",
        draft: false,
        changed_files: 1,
        base: { sha: currentBase, ref: "main", repo: { id: REPOSITORY_ID } },
        head: { sha: HEAD, repo: { id: REPOSITORY_ID } },
      })
    }

    if (url.pathname === `/repos/${REPOSITORY}/tarball/${HEAD}`) {
      assert.equal(incoming.method, "GET")
      assert.equal(authorization, `Bearer ${SOURCE_TOKEN}`)

      return new RuntimeResponse(null, { status: 302, headers: { Location: ARCHIVE_URL } })
    }

    if (url.pathname === `/repos/${REPOSITORY}/commits/${HEAD}/check-runs`) {
      assert.equal(incoming.method, "GET")
      assert.equal(authorization, `Bearer ${CHECK_TOKEN}`)

      if (checks.length && publication.rejectedReads === 0) {
        publication.rejectedReads++

        return new RuntimeResponse(null, { status: 429 })
      }

      return RuntimeResponse.json({
        total_count: checks.length,
        check_runs: checks.map((check) => ({ ...check, id: CHECK_ID, app: { id: APP_ID } })),
      })
    }

    if (url.pathname === CI_CHECK_PATH) {
      assert.equal(incoming.method, "POST")
      assert.equal(authorization, `Bearer ${CHECK_TOKEN}`)
      const body = await incoming.json()
      const check = Check.parse(body)

      assert.doesNotMatch(JSON.stringify(body), new RegExp(JOB_LOG))

      publication.postAttempts++

      if (publication.postAttempts === 1) {
        return new RuntimeResponse(null, {
          status: 429,
          headers: { "Retry-After": String(RETRY_AFTER_SECONDS) },
        })
      }

      checks.push(check)

      // GitHub accepted the check, but the gateway did not confirm that write.
      return new RuntimeResponse(null, { status: 503 })
    }

    return null
  }

  return {
    respond,
    checks,
    fetched,
    publication,
    retarget() {
      currentBase = "c".repeat(40)
    },
    holdArchive() {
      assert.equal(pauseNextArchive, null)
      const arrived = Promise.withResolvers<void>()
      const resume = Promise.withResolvers<void>()

      pauseNextArchive = () => {
        arrived.resolve()

        return resume.promise
      }

      return { arrived: arrived.promise, release: resume.resolve }
    },
  }
}

const PublicationState = z.object({
  publish_until: z.number().nullable(),
  publish_intent: z.number().nullable(),
  published_at: z.number().nullable(),
})

async function publicationState(db: Runtime["db"], jobId: string) {
  const row = await db
    .prepare("SELECT publish_until, publish_intent, published_at FROM github_ci_jobs WHERE id = ?")
    .bind(jobId)
    .first()

  return PublicationState.parse(row)
}

async function allowPublicationRetry(db: Runtime["db"], jobId: string) {
  const change = await db
    .prepare("UPDATE github_ci_jobs SET publish_until = 0 WHERE id = ?")
    .bind(jobId)
    .run()

  assert.equal(change.meta.changes, 1)
}

async function deliver(
  worker: Runtime["worker"],
  delivery: string,
  { headRepository = REPOSITORY_ID, pullNumber = PULL } = {},
) {
  const body = JSON.stringify({
    action: "synchronize",
    number: pullNumber,
    installation: { id: INSTALLATION_ID },
    repository: { id: REPOSITORY_ID, full_name: REPOSITORY },
    pull_request: {
      number: pullNumber,
      state: "open",
      draft: false,
      base: { sha: BASE, ref: "main", repo: { id: REPOSITORY_ID } },
      head: { sha: HEAD, repo: { id: headRepository } },
    },
  })

  return worker.fetch(`${FIXTURE.origin}/hooks/github/app`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "pull_request",
      "X-GitHub-Delivery": delivery,
      "X-Hub-Signature-256": `sha256=${createHmac("sha256", SIGNING_SECRET).update(body).digest("hex")}`,
    },
    body,
    redirect: "manual",
  })
}

function claimRequest(worker: Runtime["worker"], authorization: string) {
  return request(worker, "/runner/ci/claim", {
    method: "POST",
    headers: { Authorization: authorization },
  })
}

async function projectCiRunnerSeen(worker: Runtime["worker"], path: string, token: string) {
  const response = await request(worker, path, {
    headers: { Authorization: `Bearer ${token}` },
  })

  assert.equal(response.status, 200)

  return z.object({ nativeCi: z.object({ runnerSeen: z.boolean() }) }).parse(await response.json())
    .nativeCi.runnerSeen
}

interface Lease {
  id: string
  token: string
}

async function claim(
  worker: Runtime["worker"],
  authorization: string,
  archive: Awaited<ReturnType<typeof makeArchive>>,
): Promise<Lease> {
  const response = await claimRequest(worker, authorization)

  return readClaim(response, archive)
}

async function readClaim(
  response: Awaited<ReturnType<typeof claimRequest>>,
  archive: Awaited<ReturnType<typeof makeArchive>>,
): Promise<Lease> {
  assert.equal(response.status, 200, `CI claim returned ${response.status}`)
  const id = z.uuid().parse(response.headers.get("X-Vex-Job-Id"))
  const token = z.uuid().parse(response.headers.get("X-Vex-Job-Lease"))

  assert.equal(response.headers.get("X-Vex-Head-Sha"), HEAD)
  assert.equal(response.headers.get("X-Vex-Source-Sha256"), archive.sha256)
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), archive.tar)

  return { id, token }
}

function leaseStatus(worker: Runtime["worker"], authorization: string, lease: Lease) {
  return request(worker, `/runner/ci/jobs/${lease.id}/lease`, {
    headers: { Authorization: authorization, "X-Vex-Job-Lease": lease.token },
  })
}

function complete(
  worker: Runtime["worker"],
  authorization: string,
  lease: Lease,
  exitCode = 0,
  output = JOB_LOG,
) {
  return request(worker, `/runner/ci/jobs/${lease.id}/result`, {
    method: "POST",
    headers: { Authorization: authorization },
    body: { leaseId: lease.token, kind: "completed", exitCode, output, truncated: false },
  })
}

interface ScopedCiFixture {
  projectId: number
  projectPath: string
  ownerToken: string
  pairedAuthorization: string
  pairedLease: Lease
  archive: Awaited<ReturnType<typeof makeArchive>>
  github: ReturnType<typeof githubProvider>
}

async function checkScopedCiCredentials(runtime: Runtime, fixture: ScopedCiFixture) {
  const { worker, db } = runtime
  const { projectId, projectPath, ownerToken, pairedAuthorization, pairedLease, archive, github } =
    fixture
  const owner = { Authorization: `Bearer ${ownerToken}`, Origin: FIXTURE.origin }
  const credentialPath = (jobId: string) => `${projectPath}/ci/jobs/${jobId}/credential`
  const queue = async (pullNumber: number) => {
    const delivery = await deliver(worker, `native-ci-scoped-${pullNumber}`, { pullNumber })

    assert.equal(delivery.status, 202)
    await delivery.text()
    const row = await db
      .prepare("SELECT id FROM github_ci_jobs WHERE pull_number = ? AND status = 'queued'")
      .bind(pullNumber)
      .first("id")

    return z.uuid().parse(row)
  }
  const issue = async (jobId: string) => {
    const response = await request(worker, credentialPath(jobId), {
      method: "POST",
      headers: owner,
    })

    assert.equal(response.status, 200)
    assert.equal(response.headers.get("Cache-Control"), "private, no-store")
    const { token, expiresAt } = z
      .object({ token: z.string(), expiresAt: z.int() })
      .parse(await response.json())

    assert.ok(token.startsWith(`vci_${jobId}.`) && /\.[A-Za-z0-9_-]{43}$/.test(token))
    assert.ok(expiresAt > Date.now())

    return `Bearer ${token}`
  }

  const jobId = await queue(SCOPED_PULL)
  const path = credentialPath(jobId)
  const outsider = await seedOwnerSession(db, {
    userId: "github_ci_fixture_outsider",
    email: "ci-outsider@example.test",
    token: "ci-outsider-session-never-a-live-credential",
  })
  const outsiderHeaders = { Authorization: `Bearer ${outsider}`, Origin: FIXTURE.origin }

  assert.equal(
    (await request(worker, path, { method: "POST", headers: { Origin: FIXTURE.origin } })).status,
    401,
  )
  assert.equal(
    (await request(worker, path, { method: "POST", headers: outsiderHeaders })).status,
    404,
  )
  const previous = await issue(jobId)

  await db
    .prepare("UPDATE github_ci_jobs SET credential_expires_at = 0 WHERE id = ?")
    .bind(jobId)
    .run()

  assert.equal((await claimRequest(worker, previous)).status, 401)
  assert.equal((await claimRequest(worker, pairedAuthorization)).status, 204)
  const authorization = await issue(jobId)

  assert.ok(previous !== authorization, "Reissuing must rotate the credential")
  assert.equal((await claimRequest(worker, previous)).status, 401)
  assert.equal((await claimRequest(worker, pairedAuthorization)).status, 204)
  assert.equal(
    (
      await request(worker, path, {
        method: "POST",
        headers: { Authorization: authorization, Origin: FIXTURE.origin },
      })
    ).status,
    401,
  )

  const attachments = await request(worker, "/runner/attachments/fixture", {
    headers: { Authorization: authorization },
  })
  const socket = await request(worker, "/runner/connect", {
    headers: { Authorization: authorization, Upgrade: "websocket" },
  })

  assert.equal(attachments.status, 401)
  assert.equal(socket.status, 401)
  await attachments.text()
  await socket.text()

  const downloadsBefore = github.fetched.length
  const claims = await Promise.all([
    claimRequest(worker, authorization),
    claimRequest(worker, authorization),
  ])

  const statuses = claims.map((response) => response.status).toSorted((a, b) => a - b)

  assert.deepEqual(statuses, [200, 204])
  const winner = claims.find((response) => response.status === 200)

  assert.ok(winner)
  const lease = await readClaim(winner, archive)
  const wrongLease = { id: lease.id, token: crypto.randomUUID() }

  assert.equal(lease.id, jobId)
  assert.equal(github.fetched.length, downloadsBefore + 1)
  assert.equal((await claimRequest(worker, authorization)).status, 204)
  assert.equal((await request(worker, path, { method: "POST", headers: owner })).status, 409)
  assert.equal((await leaseStatus(worker, authorization, lease)).status, 204)
  assert.equal((await leaseStatus(worker, authorization, wrongLease)).status, 409)
  assert.equal((await complete(worker, authorization, wrongLease)).status, 409)
  assert.equal((await leaseStatus(worker, authorization, pairedLease)).status, 409)
  assert.equal((await complete(worker, authorization, pairedLease)).status, 409)
  assert.equal((await complete(worker, pairedAuthorization, lease)).status, 409)
  const accidentalLog = authorization.replace(/^Bearer /, "")

  assert.equal((await complete(worker, authorization, lease, 0, accidentalLog)).status, 204)
  assert.equal((await complete(worker, authorization, lease, 0, accidentalLog)).status, 204)
  assert.equal((await complete(worker, authorization, lease, 7, accidentalLog)).status, 409)
  const savedOutput = await db
    .prepare("SELECT output FROM github_ci_jobs WHERE id = ?")
    .bind(jobId)
    .first("output")

  assert.equal(savedOutput, "[redacted]")

  const expired = await db
    .prepare("UPDATE github_ci_jobs SET credential_expires_at = 0 WHERE id = ?")
    .bind(jobId)
    .run()

  assert.equal(expired.meta.changes, 1)
  assert.equal((await claimRequest(worker, authorization)).status, 401)
  assert.equal((await leaseStatus(worker, authorization, lease)).status, 401)
  assert.equal((await complete(worker, authorization, lease)).status, 401)

  const revokedJob = await queue(REVOKED_PULL)
  const revokedAuthorization = await issue(revokedJob)

  assert.equal(
    (
      await request(worker, credentialPath(revokedJob), {
        method: "DELETE",
        headers: outsiderHeaders,
      })
    ).status,
    404,
  )
  const stagedSource = github.holdArchive()
  const inFlight = claimRequest(worker, revokedAuthorization)
  let revokedLease: Lease

  try {
    await Promise.race([
      stagedSource.arrived,
      inFlight.then(() => assert.fail("The CI claim finished before the archive was staged")),
    ])
    const token = z
      .uuid()
      .parse(
        await db
          .prepare("SELECT lease_id FROM github_ci_jobs WHERE id = ?")
          .bind(revokedJob)
          .first("lease_id"),
      )

    revokedLease = { id: revokedJob, token }
    assert.equal((await leaseStatus(worker, revokedAuthorization, revokedLease)).status, 204)
    const revoked = await request(worker, credentialPath(revokedJob), {
      method: "DELETE",
      headers: owner,
    })

    assert.equal(revoked.status, 200)
    assert.equal(revoked.headers.get("Cache-Control"), "private, no-store")
    assert.deepEqual(await revoked.json(), { revoked: true })
  } finally {
    stagedSource.release()
  }

  const withheld = await inFlight

  assert.equal(withheld.status, 409)
  assert.equal(withheld.headers.has("X-Vex-Source-Sha256"), false)
  assert.equal(await withheld.text(), "")

  assert.equal((await claimRequest(worker, revokedAuthorization)).status, 401)
  assert.equal((await leaseStatus(worker, revokedAuthorization, revokedLease)).status, 401)
  assert.equal((await complete(worker, revokedAuthorization, revokedLease)).status, 401)
  const archivedJob = await queue(ARCHIVED_PULL)
  const archivedAuthorization = await issue(archivedJob)

  assert.equal((await claimRequest(worker, archivedAuthorization)).status, 204)
  // Advance the cancelled job's grace period so the same target can claim a new job.
  await db
    .prepare("UPDATE github_ci_jobs SET lease_until = 0 WHERE id = ? AND status = 'cancelled'")
    .bind(revokedJob)
    .run()

  const archivedLease = await claim(worker, archivedAuthorization, archive)
  const connected = await request(worker, `/agents/user-hub/${USER}`, {
    headers: { ...owner, Upgrade: "websocket" },
  })
  const projectSocket = connected.webSocket

  assert.equal(connected.status, 101)
  assert.ok(projectSocket)
  projectSocket.accept()

  try {
    const archived = await callSocket(projectSocket, "ci-fixture-archive", "updateProject", [
      { projectId, archived: true },
    ])

    assert.equal(archived.success, true, archived.error ?? "Could not archive the fixture project")
    assert.equal((await leaseStatus(worker, archivedAuthorization, archivedLease)).status, 401)

    const delivery = await deliver(worker, "native-ci-archived", { pullNumber: 16 })

    assert.equal(await delivery.text(), "Ignored")

    const restored = await callSocket(projectSocket, "ci-fixture-restore", "updateProject", [
      { projectId, archived: false },
    ])

    assert.equal(restored.success, true, restored.error ?? "Could not restore the fixture project")
    assert.equal((await complete(worker, archivedAuthorization, archivedLease)).status, 401)
  } finally {
    projectSocket.close()
  }

  console.log("PASS one-job CI credentials claim once, reject unrelated access, expire, and revoke")
}

/** Exercises the actual CI broker, paired-runner authorization, and GitHub check without live network access. */
export async function checkGitHubCi(directory: string) {
  const archive = await makeArchive(directory)
  const github = githubProvider(archive.gzip)
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  })
  const runtime = await startWorker(
    directory,
    undefined,
    async (incoming) => {
      try {
        return await github.respond(incoming)
      } catch (cause) {
        console.error("GitHub CI fixture response failed", new URL(incoming.url).pathname, cause)

        throw cause
      }
    },
    undefined,
    false,
    false,
    false,
    {
      GITHUB_APP_ID: String(APP_ID),
      GITHUB_APP_SLUG: "vex-ci-fixture",
      GITHUB_APP_CLIENT_ID: "fixture_ci_client_id",
      GITHUB_APP_CLIENT_SECRET: "fixture_ci_client_secret",
      GITHUB_APP_PRIVATE_KEY: privateKey,
      GITHUB_APP_WEBHOOK_SECRET: SIGNING_SECRET,
    },
  )
  const { mf, worker, db, outbound, backgroundErrors } = runtime

  try {
    const token = await seedOwnerSession(db, {
      userId: USER,
      email: FIXTURE.email,
      token: FIXTURE.token,
    })
    const primary = await pairRunner(worker, token, "primary")
    const other = await pairRunner(worker, token, "other")
    const project = await seedLinkedProject(runtime, token, primary.id)
    const projectPath = `/api/v1/projects/${project}/github`
    const invalidRunner = await claimRequest(worker, `Bearer ${USER}.${primary.id}.bad-secret`)

    assert.equal(invalidRunner.status, 401)
    const missingSecret = await request(worker, "/runner/attachments/fixture", {
      headers: { Authorization: `Bearer ${USER}.${primary.id}` },
    })

    assert.equal(missingSecret.status, 401)
    await missingSecret.text()
    const publicProject = await request(worker, projectPath)

    assert.equal(publicProject.status, 401)
    await publicProject.text()
    const disabled = await deliver(worker, "native-ci-disabled")

    assert.equal(disabled.status, 200)
    await disabled.text()
    const configured = await request(worker, `${projectPath}/ci`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin },
      body: { enabled: true },
    })

    assert.equal(configured.status, 200)
    assert.equal(
      z.object({ runnerId: z.string() }).parse(await configured.json()).runnerId,
      primary.id,
    )
    assert.equal(await projectCiRunnerSeen(worker, projectPath, token), false)
    assert.equal((await claimRequest(worker, other.authorization)).status, 204)
    assert.equal(await projectCiRunnerSeen(worker, projectPath, token), false)
    const fork = await deliver(worker, "native-ci-fork", { headRepository: REPOSITORY_ID + 1 })

    assert.equal(fork.status, 200)
    await fork.text()
    assert.equal((await claimRequest(worker, primary.authorization)).status, 204)
    assert.equal(await projectCiRunnerSeen(worker, projectPath, token), true)
    const queued = await deliver(worker, "native-ci-primary")
    const duplicate = await deliver(worker, "native-ci-duplicate")

    assert.ok(queued.ok)
    assert.ok(duplicate.ok)
    await queued.text()
    await duplicate.text()
    assert.equal(await db.prepare("SELECT COUNT(*) AS total FROM github_ci_jobs").first("total"), 1)
    assert.equal((await claimRequest(worker, other.authorization)).status, 204)
    const first = await claim(worker, primary.authorization, archive)

    github.retarget()
    assert.equal((await worker.scheduled({ cron: "* * * * *" })).outcome, "ok")

    assert.equal((await leaseStatus(worker, primary.authorization, first)).status, 204)
    assert.equal((await leaseStatus(worker, other.authorization, first)).status, 409)
    assert.equal((await complete(worker, other.authorization, first)).status, 409)
    // Move only the local fixture clock for this lease. The broker must issue a new lease.
    const expired = await db
      .prepare("UPDATE github_ci_jobs SET lease_until = 0 WHERE id = ? AND status = 'running'")
      .bind(first.id)
      .run()

    assert.equal(expired.meta.changes, 1)
    assert.equal((await complete(worker, primary.authorization, first)).status, 409)
    const second = await claim(worker, primary.authorization, archive)

    assert.equal(second.id, first.id)
    assert.notEqual(second.token, first.token)
    assert.equal((await leaseStatus(worker, primary.authorization, first)).status, 409)
    assert.equal((await complete(worker, primary.authorization, second)).status, 204)
    assert.equal((await complete(worker, primary.authorization, second, 7)).status, 204)
    assert.equal((await claimRequest(worker, primary.authorization)).status, 204)
    const view = await request(worker, projectPath, {
      headers: { Authorization: `Bearer ${token}` },
    })

    assert.equal(view.status, 200)
    const summary = z
      .object({
        nativeCi: z.object({
          runnerId: z.literal(primary.id),
          runs: z.tuple([
            z.object({
              id: z.literal(second.id),
              headSha: z.literal(HEAD),
              exitCode: z.literal(0),
              status: z.literal("completed"),
              output: z.literal(JOB_LOG),
            }),
          ]),
        }),
      })
      .parse(await view.json())

    assert.equal(summary.nativeCi.runs[0].id, second.id)
    const publicationStarted = Date.now()

    assert.equal((await worker.scheduled({ cron: "* * * * *" })).outcome, "ok")

    const rejectedWrite = await publicationState(db, second.id)

    assert.equal(rejectedWrite.publish_intent, null)
    assert.equal(rejectedWrite.published_at, null)
    assert.ok(rejectedWrite.publish_until)
    assert.ok(rejectedWrite.publish_until >= publicationStarted + RETRY_AFTER_SECONDS * 1_000)
    assert.equal(github.checks.length, 0)
    assert.equal(github.publication.postAttempts, 1)

    assert.equal((await worker.scheduled({ cron: "* * * * *" })).outcome, "ok")
    assert.equal(github.publication.postAttempts, 1)

    await allowPublicationRetry(db, second.id)

    assert.equal((await worker.scheduled({ cron: "* * * * *" })).outcome, "ok")

    const unconfirmedWrite = await publicationState(db, second.id)

    assert.ok(unconfirmedWrite.publish_intent)
    assert.equal(unconfirmedWrite.published_at, null)
    assert.equal(github.publication.postAttempts, 2)
    assert.equal(github.checks.length, 1)

    await allowPublicationRetry(db, second.id)

    assert.equal((await worker.scheduled({ cron: "* * * * *" })).outcome, "ok")

    const rejectedRead = await publicationState(db, second.id)

    assert.equal(rejectedRead.publish_intent, unconfirmedWrite.publish_intent)
    assert.equal(rejectedRead.published_at, null)
    assert.equal(github.publication.rejectedReads, 1)
    assert.equal(github.publication.postAttempts, 2)

    await allowPublicationRetry(db, second.id)

    assert.equal((await worker.scheduled({ cron: "* * * * *" })).outcome, "ok")

    const reconciled = await publicationState(db, second.id)

    assert.ok(reconciled.published_at)
    assert.equal(github.publication.postAttempts, 2)
    assert.equal(github.checks.length, 1)
    assert.equal(github.checks[0]?.external_id, second.id)
    assert.equal(github.fetched.length, 2)
    await checkScopedCiCredentials(runtime, {
      projectId: project,
      projectPath,
      ownerToken: token,
      pairedAuthorization: primary.authorization,
      pairedLease: second,
      archive,
      github,
    })

    const turnOff = await request(worker, `${projectPath}/ci`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin },
      body: { enabled: false },
    })

    assert.equal(turnOff.status, 200)
    await turnOff.text()
    assert.equal(await projectCiRunnerSeen(worker, projectPath, token), false)
    assert.deepEqual(outbound, [])
    assert.deepEqual(backgroundErrors, [])
    console.log(
      "PASS isolated CI brokers exact source, fences leases and reconciles a single log-free check",
    )
  } finally {
    await mf.dispose()
  }
}
