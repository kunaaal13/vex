import type { JsonValue } from "@vex/core/utils/json"
import { z } from "zod"

import { toBase64Url } from "../auth/hmac"

const API = "https://api.github.com"
const OAUTH = "https://github.com/login/oauth/access_token"
const CODELOAD = "https://codeload.github.com"
const API_VERSION = "2026-03-10"
const PAGE_SIZE = 100
const LIST_PAGES = 30
const REVIEW_PAGES = 3
const JSON_LIMIT = 2_000_000
const SKILL_LIMIT = 20_000
const SOURCE_GZIP_LIMIT = 16 * 1024 * 1024
const SOURCE_TAR_LIMIT = 32 * 1024 * 1024
const SHA = z.string().regex(/^[a-f0-9]{40}$/)
const ID = z.int().positive()
const SEGMENT = z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/)
const RUN_ID = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
const encoder = new TextEncoder()

const Repository = z.object({
  id: ID,
  name: SEGMENT,
  owner: z.object({ login: SEGMENT }),
  default_branch: z.string().min(1).max(1024),
})
const UserRepository = Repository.extend({
  permissions: z.object({ admin: z.boolean() }).optional(),
})
const Installation = z.object({ id: ID, app_id: ID, suspended_at: z.string().nullable() })
const Installations = z.object({ installations: z.array(Installation) })
const Repositories = z.object({ repositories: z.array(Repository) })
const UserRepositories = z.object({ repositories: z.array(UserRepository) })
const Token = z.object({ token: z.string().min(1) })
const UserToken = z.object({ access_token: z.string().min(1) })
const Pull = z.object({
  number: ID,
  base: z.object({ sha: SHA, ref: z.string().min(1).max(1024), repo: z.object({ id: ID }) }),
  head: z.object({ sha: SHA, repo: z.object({ id: ID }).nullish() }),
  title: z.string(),
  body: z.string().nullable(),
  state: z.enum(["open", "closed"]),
  draft: z.boolean(),
  changed_files: z.int().nonnegative(),
})
const PullFiles = z.array(z.object({ filename: z.string(), patch: z.string().optional() }))
const Review = z.object({
  id: ID,
  body: z.string().nullable(),
  commit_id: SHA,
  user: z.object({ login: z.string() }).nullable(),
})
const Check = z.object({
  id: ID,
  app: z.object({ id: ID }).nullable(),
  external_id: z.string().nullable(),
  head_sha: SHA,
  name: z.string(),
})
const Checks = z.object({ check_runs: z.array(Check) })
const RemoteId = z.object({ id: ID })

const DEFAULT_SKILLS = [
  "AGENTS.md",
  ".agents/skills/code-review/SKILL.md",
  ".agents/skills/code-conventions/SKILL.md",
]

/** Worker-held GitHub App configuration. Never send these values to a runner or browser. */
export interface GitHubAppConfig {
  appId: string
  appSlug: string
  clientId: string
  clientSecret: string
  privateKey: string
}

/** The numeric IDs of the installation and its selected repository. */
export interface GitHubRepositoryBinding {
  installationId: number
  repositoryId: number
}

/** Repository routing keys and the latest verified display name. */
export interface GitHubRepository extends GitHubRepositoryBinding {
  owner: string
  name: string
  defaultBranch: string
}

/** PR state fetched through the selected repository's current installation. */
export interface GitHubPullRequest {
  number: number
  baseSha: string
  headSha: string
  open: boolean
  draft: boolean
  title: string
  body: string
}

/** Bounded PR patches and instructions read from the exact base commit. */
export interface GitHubReviewContext {
  pullRequest: GitHubPullRequest
  files: GitHubChangedFile[]
  skills: { path: string; content: string }[]
  incomplete: boolean
}

interface GitHubChangedFile {
  path: string
  patch: string | null
}

/** The GitHub OAuth callback and the repository selected in Vex before authorization. */
export interface GitHubConnectInput {
  code: string
  repository: string
  installationId?: number
  redirectUri?: string
  codeVerifier?: string
}

/** A review names both immutable revisions and the PR whose state must still match them. */
export interface GitHubReviewPin {
  pullNumber: number
  baseSha: string
  headSha: string
}

/** A comment on an added line of a pinned patch. */
export interface GitHubReviewComment {
  path: string
  line: number
  body: string
}

interface GitHubWriteGuard {
  beforeWrite?: () => Promise<boolean>
  onRateLimit?: (retryAt: number) => Promise<void>
}

/** One advisory review. A stable run ID lets Vex find it after an ambiguous response. */
export interface GitHubReviewPublication extends GitHubReviewPin, GitHubWriteGuard {
  runId: string
  body: string
  comments?: readonly GitHubReviewComment[]
  reconcileOnly?: boolean
}

/** A check's exact head SHA, current status and local run ID. */
export interface GitHubCheckPublication extends GitHubWriteGuard {
  runId: string
  name: string
  headSha: string
  status: "queued" | "in_progress" | "completed"
  conclusion?:
    | "action_required"
    | "cancelled"
    | "failure"
    | "neutral"
    | "success"
    | "skipped"
    | "timed_out"
  summary: string
  remoteId?: number
  reconcileOnly?: boolean
}

interface GitHubRequest {
  token?: string
  method?: "GET" | "POST" | "PATCH"
  accept?: string
  body?: JsonValue
}

interface RepositorySession {
  repository: GitHubRepository
  path: string
  token: string
}

type RepositoryPermissions = {
  contents?: "read"
  pull_requests?: "read" | "write"
  checks?: "write"
}

interface PullFilesResult {
  files: GitHubChangedFile[]
  incomplete: boolean
}

type PositionedComment = {
  path: string
  position: number
  body: string
}

/** Only the status crosses the adapter; GitHub response bodies may contain private data. */
export class GitHubRequestError extends Error {
  constructor(readonly status: number) {
    super(`GitHub request failed (${status}).`)
    this.name = "GitHubRequestError"
  }
}

/** GitHub might have accepted a mutation. A later attempt must read before deciding what happened. */
export class GitHubWriteUnconfirmed extends Error {
  constructor() {
    super("GitHub did not confirm the write.")
    this.name = "GitHubWriteUnconfirmed"
  }
}

function rateLimitRetryAt(response: Response, now = Date.now()): number | null {
  const after = response.headers.get("retry-after")
  const remaining = response.headers.get("x-ratelimit-remaining")

  if (response.status !== 429 && (response.status !== 403 || (!after && remaining !== "0")))
    return null

  const reset = remaining === "0" ? response.headers.get("x-ratelimit-reset") : null
  const afterTime = after && /^\d{1,9}$/.test(after) ? now + Number(after) * 1_000 : 0
  const resetTime = reset && /^\d{1,10}$/.test(reset) ? Number(reset) * 1_000 : 0
  const retryAt = Math.max(afterTime, resetTime)

  return retryAt > now ? retryAt : now + 60_000
}

function derHeader(tag: number, length: number): number[] {
  if (length < 128) return [tag, length]

  if (length < 256) return [tag, 0x81, length]

  return [tag, 0x82, length >>> 8, length & 0xff]
}

function privateKeyBytes(pem: string): Uint8Array<ArrayBuffer> {
  const normalized = pem.replaceAll("\\n", "\n").trim()
  const parsed =
    /^-----BEGIN ((?:RSA )?PRIVATE KEY)-----\s+([A-Za-z0-9+/=\s]+)-----END \1-----$/.exec(
      normalized,
    )
  const label = parsed?.[1]
  const encoded = parsed?.[2]

  if (!label || !encoded || encoded.length > 20_000)
    throw new Error("GitHub App signing key is invalid.")

  const key = Uint8Array.from(atob(encoded.replace(/\s/g, "")), (character) =>
    character.charCodeAt(0),
  )

  if (label === "PRIVATE KEY") return key

  // GitHub downloads PKCS#1 keys. Web Crypto imports an RSA private key in a PKCS#8 envelope.
  const algorithm = [
    0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
    0x05, 0x00,
  ]
  const octets = derHeader(0x04, key.byteLength)
  const outer = derHeader(0x30, algorithm.length + octets.length + key.byteLength)
  const prefix = [...outer, ...algorithm, ...octets]
  const result = new Uint8Array(prefix.length + key.byteLength)

  result.set(prefix)
  result.set(key, prefix.length)

  return result
}

async function readText(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader()

  if (!reader) return ""

  const parts: string[] = []
  const decoder = new TextDecoder()
  let size = 0

  try {
    for (;;) {
      const { value, done } = await reader.read()

      if (done) break

      size += value.byteLength

      if (size > limit) {
        void reader.cancel().catch(() => undefined)

        throw new Error("GitHub response exceeds the review limit.")
      }

      parts.push(decoder.decode(value, { stream: true }))
    }
  } finally {
    reader.releaseLock()
  }

  parts.push(decoder.decode())

  return parts.join("")
}

function sourceArchiveUrl(location: string | null, repository: GitHubRepository, sha: string): URL {
  if (!location) throw new Error("GitHub did not return a source archive location.")

  let url: URL

  try {
    url = new URL(location)
  } catch {
    throw new Error("GitHub returned an invalid source archive location.")
  }

  const repo = `/${repository.owner}/${repository.name}`.toLowerCase()
  const path = url.pathname.toLowerCase()
  const matches = path === `${repo}/legacy.tar.gz/${sha}` || path === `${repo}/tar.gz/${sha}`

  if (url.origin !== CODELOAD || url.username || url.password || url.hash || !matches)
    throw new Error("GitHub returned a source archive outside the linked commit.")

  return url
}

async function readSourceArchive(response: Response): Promise<ArrayBuffer> {
  const body = response.body

  if (!body) throw new Error("GitHub returned an empty source response.")

  const declaredBytes = Number(response.headers.get("content-length"))

  if (declaredBytes > SOURCE_GZIP_LIMIT) {
    void body.cancel().catch(() => undefined)

    throw new Error("The compressed GitHub source archive exceeds the size limit.")
  }

  let compressedBytes = 0
  const boundedGzip = body.pipeThrough(
    new TransformStream<Uint8Array, BufferSource>({
      transform(chunk, controller) {
        compressedBytes += chunk.byteLength

        if (compressedBytes > SOURCE_GZIP_LIMIT) throw new Error("Compressed source is too large.")

        controller.enqueue(new Uint8Array(chunk))
      },
    }),
  )
  const reader = boundedGzip.pipeThrough(new DecompressionStream("gzip")).getReader()
  const chunks: Uint8Array[] = []
  let tarBytes = 0

  try {
    for (;;) {
      const { value, done } = await reader.read()

      if (done) break

      tarBytes += value.byteLength

      if (tarBytes > SOURCE_TAR_LIMIT) {
        void reader.cancel().catch(() => undefined)

        throw new Error("Decompressed source is too large.")
      }

      chunks.push(value)
    }
  } catch {
    throw new Error("The GitHub source archive is invalid or exceeds the size limit.")
  } finally {
    reader.releaseLock()
  }

  if (!tarBytes) throw new Error("GitHub returned an empty source archive.")

  const archive = new ArrayBuffer(tarBytes)
  const bytes = new Uint8Array(archive)
  let offset = 0

  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  return archive
}

async function readJson<Schema extends z.ZodType>(
  response: Response,
  schema: Schema,
): Promise<z.output<Schema>> {
  const text = await readText(response, JSON_LIMIT)

  try {
    const parsed = schema.safeParse(JSON.parse(text))

    if (parsed.success) return parsed.data
  } catch {
    // Syntax and validation errors can contain response text.
  }

  throw new Error("GitHub returned an unexpected response.")
}

function repositoryPath(repository: GitHubRepository): string {
  return `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`
}

function qualifiedRepository(
  installationId: number,
  row: z.infer<typeof Repository>,
): GitHubRepository {
  return {
    installationId,
    repositoryId: row.id,
    owner: row.owner.login,
    name: row.name,
    defaultBranch: row.default_branch,
  }
}

function repositoryName(repository: string) {
  const parts = repository.trim().toLowerCase().split("/")
  const [owner, repo] = parts

  if (parts.length !== 2 || !SEGMENT.safeParse(owner).success || !SEGMENT.safeParse(repo).success)
    throw new Error("Enter the GitHub repository as owner/name.")

  return `${owner}/${repo}`
}

function presentPull(pull: z.infer<typeof Pull>): GitHubPullRequest {
  return {
    number: pull.number,
    baseSha: pull.base.sha,
    headSha: pull.head.sha,
    open: pull.state === "open",
    draft: pull.draft,
    title: pull.title.slice(0, 500),
    body: (pull.body ?? "").slice(0, 4_000),
  }
}

function matchesOpenHead(pull: z.infer<typeof Pull>, headSha: string): boolean {
  return pull.state === "open" && !pull.draft && pull.head.sha === headSha
}

function matchesPull(pull: z.infer<typeof Pull>, pin: GitHubReviewPin): boolean {
  return matchesOpenHead(pull, pin.headSha) && pull.base.sha === pin.baseSha
}

function marker(runId: string): string {
  return `<!-- vex-review:${RUN_ID.parse(runId)} -->`
}

function publicBody(text: string, limit: number): string {
  return text.replaceAll("<!--", "&lt;!--").replaceAll("-->", "--&gt;").slice(0, limit)
}

function addedPosition(patch: string, requestedLine: number): number | null {
  let position = -1
  let line = 0

  for (const entry of patch.split("\n")) {
    const nextHunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(entry)

    if (nextHunk?.[1]) {
      line = Number(nextHunk[1])
      position++
      continue
    }

    if (position < 0) continue

    position++

    if (entry.startsWith("+") && line === requestedLine) return position

    if (entry.startsWith("+") || entry.startsWith(" ")) line++
  }

  return null
}

function positionComments(
  files: readonly GitHubChangedFile[],
  comments: readonly GitHubReviewComment[],
) {
  const patches = new Map(files.map(({ path, patch }) => [path, patch]))
  const positioned: PositionedComment[] = []

  for (const comment of comments.slice(0, 30)) {
    const patch = patches.get(comment.path)
    const position = patch ? addedPosition(patch, comment.line) : null
    const body = publicBody(comment.body, 2_000).trim()

    if (position === null || !body) continue

    positioned.push({ path: comment.path, body, position })
  }

  return positioned
}

function permittedSkillPath(path: string): boolean {
  return (
    path === "AGENTS.md" ||
    /^\.agents\/skills\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}\/SKILL\.md$/.test(path)
  )
}

/** GitHub read and publish operations for a Vex-owned installation/repository binding. */
export class GitHubAutomation {
  private key: Promise<CryptoKey> | undefined

  constructor(
    private readonly config: GitHubAppConfig,
    private readonly request: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private async requestGitHub(url: string, request: GitHubRequest = {}): Promise<Response> {
    const headers = new Headers({ Accept: request.accept ?? "application/vnd.github+json" })
    const body = request.body === undefined ? null : JSON.stringify(request.body)
    const send = this.request

    if (url.startsWith(`${API}/`)) headers.set("X-GitHub-Api-Version", API_VERSION)

    if (request.token) headers.set("Authorization", `Bearer ${request.token}`)

    if (body) headers.set("Content-Type", "application/json")

    return send(url, {
      method: request.method ?? "GET",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    })
  }

  private async githubJson<Schema extends z.ZodType>(
    path: string,
    schema: Schema,
    request: GitHubRequest,
  ): Promise<z.output<Schema>> {
    const response = await this.requestGitHub(`${API}${path}`, request)

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined)

      throw new GitHubRequestError(response.status)
    }

    return readJson(response, schema)
  }

  private async appJwt(): Promise<string> {
    try {
      this.key ??= crypto.subtle.importKey(
        "pkcs8",
        privateKeyBytes(this.config.privateKey),
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"],
      )
      const now = Math.floor(this.now() / 1_000)
      const header = toBase64Url(encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })))
      const claims = toBase64Url(
        encoder.encode(
          JSON.stringify({ iat: now - 60, exp: now + 540, iss: this.config.clientId }),
        ),
      )
      const content = `${header}.${claims}`
      const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        await this.key,
        encoder.encode(content),
      )

      return `${content}.${toBase64Url(new Uint8Array(signature))}`
    } catch {
      throw new Error("GitHub App signing key is invalid.")
    }
  }

  private async repositorySession(
    binding: GitHubRepositoryBinding,
    permissions: RepositoryPermissions,
  ): Promise<RepositorySession> {
    const installationId = ID.parse(binding.installationId)
    const repositoryId = ID.parse(binding.repositoryId)
    const appToken = await this.appJwt()
    const { token } = await this.githubJson(
      `/app/installations/${installationId}/access_tokens`,
      Token,
      { method: "POST", token: appToken, body: { repository_ids: [repositoryId], permissions } },
    )
    const result = await this.githubJson("/installation/repositories?per_page=100", Repositories, {
      token,
    })
    const row = result.repositories.find(({ id }) => id === repositoryId)

    if (!row) throw new Error("The GitHub installation cannot access this repository.")

    const repository = qualifiedRepository(installationId, row)

    return { repository, path: repositoryPath(repository), token }
  }

  private async findUserRepository(token: string, installationId: number, requested: string) {
    for (let page = 1; page <= LIST_PAGES; page++) {
      const { repositories } = await this.githubJson(
        `/user/installations/${installationId}/repositories?per_page=${PAGE_SIZE}&page=${page}`,
        UserRepositories,
        { token },
      )
      const row = repositories.find(
        ({ owner, name }) => `${owner.login}/${name}`.toLowerCase() === requested,
      )

      if (row?.permissions?.admin) return qualifiedRepository(installationId, row)

      if (row || repositories.length < PAGE_SIZE) break
    }

    return null
  }

  private async userRepository(token: string, repository: string, installationId?: number) {
    const appId = ID.parse(Number(this.config.appId))

    for (let page = 1; page <= LIST_PAGES; page++) {
      const { installations } = await this.githubJson(
        `/user/installations?per_page=${PAGE_SIZE}&page=${page}`,
        Installations,
        { token },
      )

      for (const installation of installations) {
        if (installation.app_id !== appId || installation.suspended_at) continue

        if (installationId && installation.id !== installationId) continue

        const selected = await this.findUserRepository(token, installation.id, repository)

        if (selected) return selected

        if (installationId) return null
      }

      if (installations.length < PAGE_SIZE) break
    }

    return null
  }

  /** Find this app's active installation for a repository before asking the user to authorize it. */
  async installationFor(repository: string): Promise<number | null> {
    const requested = repositoryName(repository)
    const token = await this.appJwt()
    const response = await this.requestGitHub(`${API}/repos/${requested}/installation`, { token })

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined)

      if (response.status === 404) return null

      throw new GitHubRequestError(response.status)
    }

    const installation = await readJson(response, Installation)

    if (installation.app_id !== Number(this.config.appId) || installation.suspended_at)
      throw new Error("The GitHub App installation is unavailable.")

    return installation.id
  }

  /** Prove the OAuth user is a repository admin in the selected installation, then discard the user token. */
  async connect(input: GitHubConnectInput): Promise<GitHubRepository> {
    const requested = repositoryName(input.repository)
    const body: {
      client_id: string
      client_secret: string
      code: string
      redirect_uri?: string
      code_verifier?: string
    } = {
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      code: input.code,
    }

    if (input.redirectUri) body.redirect_uri = input.redirectUri

    if (input.codeVerifier) body.code_verifier = input.codeVerifier

    const response = await this.requestGitHub(OAUTH, {
      method: "POST",
      accept: "application/json",
      body,
    })

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined)

      throw new GitHubRequestError(response.status)
    }

    const { access_token: token } = await readJson(response, UserToken)
    const repository = await this.userRepository(token, requested, input.installationId)

    if (!repository) throw new Error("GitHub did not confirm admin access to this repository.")

    return repository
  }

  private async fetchPull(session: RepositorySession, number: number) {
    const pull = await this.githubJson(`${session.path}/pulls/${ID.parse(number)}`, Pull, {
      token: session.token,
    })

    if (pull.number !== number || pull.base.repo.id !== session.repository.repositoryId)
      throw new Error("GitHub returned a pull request outside the linked repository.")

    return pull
  }

  /** Fetch current PR state from GitHub to validate an event or a review. */
  async pullRequest(binding: GitHubRepositoryBinding, number: number): Promise<GitHubPullRequest> {
    const session = await this.repositorySession(binding, { pull_requests: "read" })
    const pull = await this.fetchPull(session, number)

    return presentPull(pull)
  }

  /** Stage the exact head of a still-open, same-repository PR as an uncompressed tar. */
  async sourceArchive(
    binding: GitHubRepositoryBinding,
    input: Pick<GitHubReviewPin, "pullNumber" | "headSha">,
  ): Promise<ArrayBuffer | null> {
    const session = await this.repositorySession(binding, {
      contents: "read",
      pull_requests: "read",
    })
    const pull = await this.fetchPull(session, input.pullNumber)

    if (
      !matchesOpenHead(pull, input.headSha) ||
      pull.head.repo?.id !== session.repository.repositoryId
    )
      return null

    const source = await this.requestGitHub(`${API}${session.path}/tarball/${pull.head.sha}`, {
      token: session.token,
    })

    void source.body?.cancel().catch(() => undefined)

    if (source.status !== 302) throw new GitHubRequestError(source.status)

    const url = sourceArchiveUrl(source.headers.get("location"), session.repository, pull.head.sha)
    let download: Response

    try {
      // The redirect carries a temporary download credential. It does not need the App token.
      download = await this.requestGitHub(url.toString(), { accept: "application/octet-stream" })
    } catch {
      throw new Error("Could not download the GitHub source archive.")
    }

    if (download.status !== 200) {
      void download.body?.cancel().catch(() => undefined)

      throw new GitHubRequestError(download.status)
    }

    const archive = await readSourceArchive(download)
    const latest = await this.fetchPull(session, input.pullNumber)

    if (
      !matchesOpenHead(latest, input.headSha) ||
      latest.head.repo?.id !== session.repository.repositoryId
    )
      return null

    return archive
  }

  private async pullFiles(
    session: RepositorySession,
    pull: z.infer<typeof Pull>,
  ): Promise<PullFilesResult> {
    const files: GitHubChangedFile[] = []
    const seen = new Set<string>()
    let incomplete = false

    for (let page = 1; page <= REVIEW_PAGES && files.length < pull.changed_files; page++) {
      const rows = await this.githubJson(
        `${session.path}/pulls/${pull.number}/files?per_page=${PAGE_SIZE}&page=${page}`,
        PullFiles,
        { token: session.token },
      )

      for (const row of rows) {
        if (seen.has(row.filename)) {
          incomplete = true
          continue
        }

        const patch = row.patch ?? null

        seen.add(row.filename)
        files.push({ path: row.filename, patch })

        if (!patch) incomplete = true
      }

      if (rows.length < PAGE_SIZE) break
    }

    return { files, incomplete: incomplete || files.length !== pull.changed_files }
  }

  private async baseSkill(session: RepositorySession, path: string, sha: string) {
    const file = path.split("/").map(encodeURIComponent).join("/")
    const url = `${API}${session.path}/contents/${file}?ref=${SHA.parse(sha)}`
    const response = await this.requestGitHub(url, {
      token: session.token,
      accept: "application/vnd.github.raw+json",
    })

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined)

      if (response.status === 404) return null

      throw new GitHubRequestError(response.status)
    }

    return { path, content: await readText(response, SKILL_LIMIT) }
  }

  /** Get PR patches between two matching snapshots and compare skills against the exact base SHA. */
  async reviewContext(
    binding: GitHubRepositoryBinding,
    input: GitHubReviewPin & { skillPaths?: readonly string[] },
  ): Promise<GitHubReviewContext | null> {
    const session = await this.repositorySession(binding, {
      contents: "read",
      pull_requests: "read",
    })
    const pull = await this.fetchPull(session, input.pullNumber)

    if (!matchesPull(pull, input)) return null

    const paths = [...new Set(input.skillPaths ?? DEFAULT_SKILLS)].slice(0, 6)

    if (!paths.every(permittedSkillPath)) throw new Error("Choose a repository skill or AGENTS.md.")

    const defaultBranch = session.repository.defaultBranch
    const [result, suppliedSkills] = await Promise.all([
      this.pullFiles(session, pull),
      pull.base.ref === defaultBranch
        ? Promise.all(paths.map((path) => this.baseSkill(session, path, pull.base.sha)))
        : [],
    ])
    const latest = await this.fetchPull(session, input.pullNumber)

    if (!matchesPull(latest, input)) return null

    const skills: GitHubReviewContext["skills"] = []

    if (latest.base.ref === defaultBranch) {
      for (const skill of suppliedSkills) {
        if (skill) skills.push(skill)
      }
    }

    return {
      pullRequest: presentPull(pull),
      files: result.files,
      incomplete: result.incomplete,
      skills,
    }
  }

  private async findReview(
    session: RepositorySession,
    input: GitHubReviewPublication,
    tokenMarker: string,
  ) {
    const author = `${this.config.appSlug.toLowerCase()}[bot]`

    for (let page = 1; page <= LIST_PAGES; page++) {
      const reviews = await this.githubJson(
        `${session.path}/pulls/${input.pullNumber}/reviews?per_page=${PAGE_SIZE}&page=${page}`,
        z.array(Review),
        { token: session.token },
      )
      const match = reviews.find(
        (review) =>
          review.user?.login.toLowerCase() === author &&
          review.commit_id === input.headSha &&
          review.body?.endsWith(tokenMarker),
      )

      if (match) return match.id

      if (reviews.length < PAGE_SIZE) return null
    }

    throw new Error("GitHub review history exceeds the confirmation limit.")
  }

  private async write(
    path: string,
    method: "POST" | "PATCH",
    token: string,
    body: JsonValue,
    guard: GitHubWriteGuard,
  ): Promise<number | null> {
    if (guard.beforeWrite) {
      const permitted = await guard.beforeWrite()

      if (!permitted) return null
    }

    let response: Response

    try {
      response = await this.requestGitHub(`${API}${path}`, { method, token, body })
    } catch {
      throw new GitHubWriteUnconfirmed()
    }

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined)

      if (response.status === 408 || response.status >= 500) throw new GitHubWriteUnconfirmed()

      const retryAt = rateLimitRetryAt(response)

      if (retryAt) await guard.onRateLimit?.(retryAt)

      throw new GitHubRequestError(response.status)
    }

    try {
      const { id } = await readJson(response, RemoteId)

      return id
    } catch {
      throw new GitHubWriteUnconfirmed()
    }
  }

  /** Publish one advisory review with verified added-line positions, or just reconcile by run ID. */
  async publishReview(
    binding: GitHubRepositoryBinding,
    input: GitHubReviewPublication,
  ): Promise<number | null> {
    ID.parse(input.pullNumber)
    const tokenMarker = marker(input.runId)
    const session = await this.repositorySession(binding, { pull_requests: "write" })
    const existing = await this.findReview(session, input, tokenMarker)

    if (existing || input.reconcileOnly) return existing

    const pull = await this.fetchPull(session, input.pullNumber)

    if (!matchesPull(pull, input)) return null

    const candidates = input.comments ?? []
    let comments: PositionedComment[] = []

    if (candidates.length) {
      const result = await this.pullFiles(session, pull)
      const latest = await this.fetchPull(session, input.pullNumber)

      if (!matchesPull(latest, input)) return null

      comments = positionComments(result.files, candidates)
    }

    const body = [publicBody(input.body, 8_000).trim(), tokenMarker].join("\n\n")

    return this.write(
      `${session.path}/pulls/${input.pullNumber}/reviews`,
      "POST",
      session.token,
      { commit_id: input.headSha, event: "COMMENT", body, comments },
      input,
    )
  }

  private async findCheck(session: RepositorySession, input: GitHubCheckPublication) {
    const match = (check: z.infer<typeof Check>) =>
      check.app?.id === Number(this.config.appId) &&
      check.external_id === input.runId &&
      check.head_sha === input.headSha &&
      check.name === input.name

    if (input.remoteId) {
      const check = await this.githubJson(
        `${session.path}/check-runs/${ID.parse(input.remoteId)}`,
        Check,
        { token: session.token },
      )

      if (!match(check)) throw new Error("The GitHub check does not belong to this run.")

      return check.id
    }

    const scope = new URLSearchParams({
      filter: "all",
      check_name: input.name,
      app_id: this.config.appId,
      per_page: String(PAGE_SIZE),
    })

    for (let page = 1; page <= LIST_PAGES; page++) {
      scope.set("page", String(page))
      const { check_runs: checks } = await this.githubJson(
        `${session.path}/commits/${input.headSha}/check-runs?${scope.toString()}`,
        Checks,
        { token: session.token },
      )
      const check = checks.find(match)

      if (check) return check.id

      if (checks.length < PAGE_SIZE) return null
    }

    throw new Error("GitHub check history exceeds the confirmation limit.")
  }

  /** Upsert a GitHub check for the exact commit or locate it after an unconfirmed create. */
  async publishCheck(
    binding: GitHubRepositoryBinding,
    input: GitHubCheckPublication,
  ): Promise<number | null> {
    const head = SHA.parse(input.headSha)
    const id = RUN_ID.parse(input.runId)
    const name = z.string().min(1).max(100).parse(input.name)
    const session = await this.repositorySession(binding, { checks: "write" })
    const existing = await this.findCheck(session, input)

    if (input.reconcileOnly) return existing

    const payload = {
      status: input.status,
      external_id: id,
      output: { title: name, summary: publicBody(input.summary, 8_000) },
    }
    const body =
      input.status === "completed"
        ? { ...payload, conclusion: input.conclusion ?? "neutral" }
        : payload

    if (existing)
      return this.write(
        `${session.path}/check-runs/${existing}`,
        "PATCH",
        session.token,
        body,
        input,
      )

    return this.write(
      `${session.path}/check-runs`,
      "POST",
      session.token,
      { ...body, name, head_sha: head },
      input,
    )
  }
}
