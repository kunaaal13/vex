import { mkdtemp, open, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { parseArgs } from "node:util"

import { isError } from "@vex/core/shared/guards"
import { type CiExecutionResult, type CiExecutorConfig, probeCi, runCi } from "@vex/runner/ci"
import { type RunnerConfig, runnerAuthorization } from "@vex/runner/config"

import { readConfig } from "./config"

const CLAIM_TIMEOUT = 30_000
const LEASE_INTERVAL = 4_000
const LEASE_TIMEOUT = 4_000
const RESULT_TIMEOUT = 10_000
const RESULT_RETRY_DELAYS = [0, 1_000, 2_000]
const IDLE_INTERVAL = 5_000
const RETRY_INTERVAL = 30_000
const MAX_SOURCE_BYTES = 64 * 1024 * 1024
const CI_ORIGIN = "https://app.tryvex.cc"
const SCOPED_TOKEN_LENGTH = 84
const HTTPS_ORIGIN = /^https:\/\/[^\s/?#@\\]+\/?$/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SCOPED_TOKEN = /^vci_([0-9a-f-]{36})\.[A-Za-z0-9_-]{43}$/
const HEAD_SHA = /^[0-9a-f]{40}$/
const SOURCE_SHA = /^[0-9a-f]{64}$/

interface CiOptions {
  image: string
  once: boolean
  signal: AbortSignal
}

interface CiClientDependencies {
  fetch: (input: URL, init: RequestInit) => Promise<Response>
  probe: typeof probeCi
  run: typeof runCi
  log: (message: string) => void
}

const defaults: CiClientDependencies = { fetch, probe: probeCi, run: runCi, log: console.log }

interface CiAccess {
  origin: string
  authorization: string
  scopedJobId?: string
}

interface ClaimedJob {
  jobId: string
  leaseId: string
  headSha: string
  sourceSha: string
  archive: Response
}

interface LeaseStatus {
  state: "active" | "stale" | "uncertain"
}

class CiTransportUnavailable extends Error {
  override readonly name = "CiTransportUnavailable"
}

function pairedOrigin(url: string): string {
  const parsed = new URL(url)

  if (parsed.username || parsed.password) throw new Error("The paired Vex URL is invalid.")

  if (parsed.protocol === "https:") return parsed.origin

  if (parsed.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(parsed.hostname))
    return parsed.origin

  throw new Error("Vex CI requires an HTTPS pairing.")
}

function scopedOrigin(url: string): string {
  const parsed = HTTPS_ORIGIN.test(url) ? URL.parse(url) : null

  if (!parsed || parsed.protocol !== "https:" || parsed.href !== `${parsed.origin}/`)
    throw new Error("Use an HTTPS origin without credentials, a path, or a query for --url.")

  return parsed.origin
}

async function readScopedAccess(origin: string, signal: AbortSignal): Promise<CiAccess | null> {
  if (process.stdin.isTTY) throw new Error("Pipe the CI job token to standard input.")

  // A token may end with a single LF or CRLF.
  const bytes = new Uint8Array(SCOPED_TOKEN_LENGTH + 2)
  const reader = Bun.stdin.stream().getReader()
  const cancel = () => {
    void reader.cancel().catch(() => undefined)
  }

  signal.addEventListener("abort", cancel, { once: true })

  try {
    let size = 0

    while (!signal.aborted) {
      const chunk = await reader.read()

      if (chunk.done) break

      if (size + chunk.value.byteLength > bytes.byteLength)
        throw new Error("Invalid CI job token on standard input.")

      bytes.set(chunk.value, size)
      size += chunk.value.byteLength
    }

    if (signal.aborted) return null

    const token = new TextDecoder().decode(bytes.subarray(0, size)).replace(/\r?\n$/, "")
    const jobId = SCOPED_TOKEN.exec(token)?.[1]

    if (token.length !== SCOPED_TOKEN_LENGTH || !jobId || !UUID.test(jobId))
      throw new Error("Invalid CI job token on standard input.")

    return { origin, authorization: `Bearer ${token}`, scopedJobId: jobId }
  } finally {
    signal.removeEventListener("abort", cancel)
    bytes.fill(0)
    cancel()
    reader.releaseLock()
  }
}

function discard(response: Response): void {
  void response.body?.cancel().catch(() => undefined)
}

function claimed(archive: Response): ClaimedJob {
  const jobId = archive.headers.get("X-Vex-Job-Id")
  const leaseId = archive.headers.get("X-Vex-Job-Lease")
  const headSha = archive.headers.get("X-Vex-Head-Sha")
  const sourceSha = archive.headers.get("X-Vex-Source-Sha256")

  if (
    !jobId ||
    !UUID.test(jobId) ||
    !leaseId ||
    !UUID.test(leaseId) ||
    !headSha ||
    !HEAD_SHA.test(headSha) ||
    !sourceSha ||
    !SOURCE_SHA.test(sourceSha)
  ) {
    discard(archive)

    throw new Error("Vex returned an invalid CI claim.")
  }

  return { jobId, leaseId, headSha, sourceSha, archive }
}

class CiBroker {
  constructor(
    private readonly access: CiAccess,
    private readonly go: CiClientDependencies["fetch"],
  ) {}

  private async request(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const headers = new Headers(init.headers)
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout

    headers.set("Authorization", this.access.authorization)

    let response: Response

    try {
      response = await this.go(new URL(path, this.access.origin), {
        ...init,
        headers,
        signal,
        redirect: "manual",
      })
    } catch {
      throw new CiTransportUnavailable("The Vex CI service could not be reached.")
    }

    if (response.status >= 300 && response.status < 400) {
      discard(response)

      throw new Error("Vex CI refused a redirect. Check the Vex origin.")
    }

    return response
  }

  async claim(signal: AbortSignal): Promise<ClaimedJob | null> {
    const response = await this.request(
      "/runner/ci/claim",
      { method: "POST", signal },
      CLAIM_TIMEOUT,
    )

    if (response.status === 200) {
      const job = claimed(response)

      if (this.access.scopedJobId && this.access.scopedJobId !== job.jobId) {
        discard(response)

        throw new Error("Vex returned a CI claim for a different job.")
      }

      return job
    }

    discard(response)

    if (response.status === 204 || response.status === 409) return null

    if (response.status === 429 || response.status >= 500)
      throw new CiTransportUnavailable("The Vex CI service is busy.")

    if (response.status === 401 || response.status === 403) {
      const credential = this.access.scopedJobId ? "CI job token" : "runner pairing for CI"

      throw new Error(`Vex did not accept this ${credential}.`)
    }

    throw new Error(`Vex CI did not accept this claim (HTTP ${response.status}).`)
  }

  async active(job: ClaimedJob, signal: AbortSignal): Promise<boolean> {
    const response = await this.request(
      `/runner/ci/jobs/${job.jobId}/lease`,
      { method: "GET", headers: { "X-Vex-Job-Lease": job.leaseId }, signal },
      LEASE_TIMEOUT,
    )

    discard(response)

    if (response.status === 204) return true

    if (response.status === 404 || response.status === 409) return false

    throw new Error("Vex could not confirm the CI job lease.")
  }

  async report(job: ClaimedJob, result: CiExecutionResult): Promise<boolean> {
    const body = {
      leaseId: job.leaseId,
      kind: result.kind,
      output: result.kind === "unavailable" ? result.output || result.reason : result.output,
      truncated: result.truncated,
      exitCode: result.kind === "completed" ? result.exitCode : undefined,
    }
    const path = `/runner/ci/jobs/${job.jobId}/result`
    const request = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }

    // The broker accepts duplicate results for the same lease without changing the first result.
    for (const delay of RESULT_RETRY_DELAYS) {
      if (delay) await sleep(delay)

      const response = await this.request(path, request, RESULT_TIMEOUT).catch((cause) => {
        if (isError(cause) && cause.name === "CiTransportUnavailable") return null

        throw cause
      })

      if (!response) continue

      discard(response)

      if (response.ok) return true

      if (response.status === 404 || response.status === 409) return false

      if (response.status === 429 || response.status >= 500) continue

      throw new Error(`Vex did not accept the CI result (HTTP ${response.status}).`)
    }

    throw new CiTransportUnavailable("Vex could not confirm the CI result.")
  }
}

async function stage(archive: Response, path: string, signal: AbortSignal): Promise<void> {
  const media = archive.headers.get("Content-Type")?.split(";")[0]?.trim()

  if (media !== "application/x-tar" || !archive.body)
    throw new Error("Vex did not supply a CI source archive.")

  if (Number(archive.headers.get("Content-Length")) > MAX_SOURCE_BYTES)
    throw new Error("The CI source archive exceeds its size limit.")

  const file = await open(path, "wx", 0o600)
  const reader = archive.body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => undefined)
  }

  signal.addEventListener("abort", cancel, { once: true })

  try {
    let bytes = 0

    while (true) {
      signal.throwIfAborted()

      const chunk = await reader.read()

      signal.throwIfAborted()

      if (chunk.done) break

      bytes += chunk.value.byteLength

      if (bytes > MAX_SOURCE_BYTES) throw new Error("The CI source archive exceeds its size limit.")

      await file.writeFile(chunk.value)
    }
  } finally {
    signal.removeEventListener("abort", cancel)
    cancel()
    reader.releaseLock()
    await file.close()
  }
}

async function confirmLease(
  broker: CiBroker,
  job: ClaimedJob,
  lease: LeaseStatus,
  stopJob: AbortController,
  signal: AbortSignal,
): Promise<void> {
  if (lease.state !== "active" || signal.aborted) return

  try {
    const active = await broker.active(job, signal)

    if (!active && lease.state === "active") lease.state = "stale"
  } catch {
    // The caller can stop an outstanding confirmation after the job exits.
    if (signal.aborted || lease.state !== "active") return

    lease.state = "uncertain"
  }

  if (lease.state !== "active") stopJob.abort()
}

async function observeLease(
  broker: CiBroker,
  job: ClaimedJob,
  lease: LeaseStatus,
  stopJob: AbortController,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted && lease.state === "active") {
    await sleep(LEASE_INTERVAL, undefined, { signal }).catch(() => undefined)

    if (signal.aborted) return

    await confirmLease(broker, job, lease, stopJob, signal)
  }
}

async function runClaim(
  broker: CiBroker,
  job: ClaimedJob,
  config: CiExecutorConfig,
  deps: CiClientDependencies,
  stop: AbortSignal,
): Promise<number> {
  const stopJob = new AbortController()
  const stopObserver = new AbortController()
  const signal = AbortSignal.any([stopJob.signal, stop])
  const watchSignal = AbortSignal.any([stopObserver.signal, stop, stopJob.signal])
  const lease: LeaseStatus = { state: "active" }
  const archiveName = `${job.jobId}.tar`
  const path = join(config.stagingDirectory, archiveName)
  const observing = observeLease(broker, job, lease, stopJob, watchSignal)
  let result: CiExecutionResult

  try {
    await stage(job.archive, path, signal)
    await confirmLease(broker, job, lease, stopJob, signal)

    signal.throwIfAborted()

    deps.log(`Running Vex CI for ${job.headSha.slice(0, 12)}.`)
    result = await deps.run(
      config,
      { headSha: job.headSha, source: { archiveName, sha256: job.sourceSha } },
      signal,
    )
  } catch {
    result = signal.aborted
      ? { kind: "cancelled", output: "", truncated: false }
      : {
          kind: "unavailable",
          reason: "The runner could not stage the CI source archive.",
          output: "",
          truncated: false,
        }
  } finally {
    stopObserver.abort()
    await observing
    discard(job.archive)
    await rm(path, { force: true })
  }

  if (lease.state === "stale") {
    deps.log("Stopped. Vex closed this CI lease.")

    return 1
  }

  if (lease.state === "uncertain") {
    deps.log("Stopped. The runner could not confirm this CI lease.")
    result = {
      kind: "cancelled",
      output: "The runner could not confirm the job lease.",
      truncated: false,
    }
  }

  if (result.kind === "unavailable") deps.log(result.reason)

  const reported = await broker.report(job, result)

  if (!reported) {
    deps.log("Vex closed this CI lease before the result arrived.")

    return 1
  }

  if (result.kind === "completed") {
    deps.log(`Vex CI finished with exit code ${result.exitCode}.`)

    return result.exitCode
  }

  deps.log(`Vex CI ${result.kind.replace("_", " ")}.`)

  return 1
}

async function runCiBroker(
  access: CiAccess,
  options: CiOptions,
  deps: CiClientDependencies,
): Promise<number> {
  const { image, once, signal } = options
  const broker = new CiBroker(access, deps.fetch)
  const stagingDirectory = await mkdtemp(join(tmpdir(), "vex-runner-ci-"))
  const config = { image, stagingDirectory }

  try {
    const ready = await deps.probe(config, signal)

    if (signal.aborted) return 1

    if (!ready.ready) throw new Error(ready.reason)

    deps.log("Vex CI is ready to claim jobs.")

    while (!signal.aborted) {
      let job: ClaimedJob | null
      let exitCode = 1

      try {
        job = await broker.claim(signal)

        if (job) exitCode = await runClaim(broker, job, config, deps, signal)
      } catch (cause) {
        if (signal.aborted) return 1

        if (once || !isError(cause) || cause.name !== "CiTransportUnavailable") throw cause

        deps.log("Vex CI is unavailable. Retrying in 30 seconds.")
        await sleep(RETRY_INTERVAL, undefined, { signal }).catch(() => undefined)
        continue
      }

      if (once) {
        if (!job) deps.log("No CI jobs are queued for this runner.")

        return exitCode
      }

      if (!job) await sleep(IDLE_INTERVAL, undefined, { signal }).catch(() => undefined)
    }
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true })
  }

  return 1
}

/** Poll the paired Vex broker and supervise one isolated CI job at a time. */
export async function runRunnerCi(
  pairing: RunnerConfig,
  options: CiOptions,
  deps: CiClientDependencies = defaults,
): Promise<void> {
  const access = { origin: pairedOrigin(pairing.url), authorization: runnerAuthorization(pairing) }

  await runCiBroker(access, options, deps)
}

function ciArguments(args: string[]) {
  try {
    return parseArgs({
      args,
      options: {
        image: { type: "string" },
        once: { type: "boolean", default: false },
        "token-stdin": { type: "boolean", default: false },
        url: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    }).values
  } catch {
    throw new Error("Invalid Vex CI options. Run `vex ci --help` for usage.")
  }
}

/** `vex ci` is explicit opt-in. Normal runner startup never claims CI jobs. */
export async function runCiCommand(args: string[]): Promise<void> {
  const values = ciArguments(args)

  if (values.help) {
    console.log("Usage: vex ci --image <pinned-local-image> [--once]")
    console.log("       vex ci --image <pinned-local-image> --once --token-stdin [--url <origin>]")

    return
  }

  if (!values.image) throw new Error("Supply a pinned local image with `vex ci --image`.")

  if (values["token-stdin"] && !values.once) throw new Error("Use --once with --token-stdin.")

  if (values.url && !values["token-stdin"]) throw new Error("Use --token-stdin with --url.")

  const stop = new AbortController()
  const shutdown = () => stop.abort()
  const options = { image: values.image, once: values.once, signal: stop.signal }

  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)

  try {
    if (values["token-stdin"]) {
      const access = await readScopedAccess(scopedOrigin(values.url ?? CI_ORIGIN), stop.signal)

      process.exitCode = access ? await runCiBroker(access, options, defaults) : 1
    } else {
      await runRunnerCi(readConfig(), options)
    }
  } finally {
    process.off("SIGINT", shutdown)
    process.off("SIGTERM", shutdown)
  }
}
