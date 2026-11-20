import { execFile, spawn } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { lstat, mkdtemp, open, realpath, rmdir } from "node:fs/promises"
import { userInfo } from "node:os"
import { isAbsolute, join } from "node:path"
import { promisify } from "node:util"

import { redactSecrets } from "@vex/core/memory/rules"
import { isError } from "@vex/core/shared/guards"
import { z } from "zod"

const PODMAN = "/usr/bin/podman"
const RECIPE = "/usr/local/bin/vex-ci"
const HOST_COMMAND_TIMEOUT_MS = 15_000
const JOB_TIMEOUT_SECONDS = 600
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
const MAX_OUTPUT_BYTES = 128 * 1024
const CONTROL_ARGS = ["--remote=false", "--default-mounts-file=/dev/null", "--events-backend=none"]

const Image = z
  .string()
  .max(300)
  .regex(/^(?:[a-z0-9][a-z0-9.:_/-]*@)?sha256:[a-f0-9]{64}$/)
const Config = z.object({ stagingDirectory: z.string().refine(isAbsolute), image: Image })
const Input = z.object({
  headSha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  source: z.object({
    archiveName: z.string().regex(/^[a-zA-Z0-9_-]{1,100}\.tar$/),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
})

const PodmanInfo = z.object({
  host: z.object({
    cgroupVersion: z.literal("v2"),
    cgroupControllers: z.array(z.string()),
    security: z.object({ rootless: z.literal(true), seccompEnabled: z.literal(true) }),
  }),
})

/** Trusted local configuration. Only a pre-provisioned immutable image is accepted. */
export type CiExecutorConfig = z.infer<typeof Config>

/** The commit and archive digest that the trusted source broker assigned to this run. */
export type CiExecutionInput = z.infer<typeof Input>

/** Whether this account and its local Podman setup can offer isolated CI. */
export type CiAvailability = { ready: true } | { ready: false; reason: string }

interface CiOutput {
  output: string
  truncated: boolean
}

type Interrupted = "cancelled" | "timed_out"

/** The isolated command's exit or the reason Vex could not complete it. */
export type CiExecutionResult = CiOutput &
  (
    | { kind: "completed"; exitCode: number }
    | { kind: Interrupted }
    | { kind: "unavailable"; reason: string }
  )

interface Host {
  uid: number
  stagingDirectory: string
  env: NodeJS.ProcessEnv
}

const exec = promisify(execFile)

function command(host: Host, args: string[], signal?: AbortSignal) {
  return exec(PODMAN, [...CONTROL_ARGS, ...args], {
    cwd: "/",
    env: host.env,
    timeout: HOST_COMMAND_TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: MAX_OUTPUT_BYTES,
    signal,
  })
}

function privateDirectory(path: string, uid: number): Promise<boolean> {
  return lstat(path).then(
    (info) => info.isDirectory() && info.uid === uid && (info.mode & 0o077) === 0,
    () => false,
  )
}

class CiUnavailable extends Error {
  override readonly name = "CiUnavailable"
}

async function checkHost(config: CiExecutorConfig, signal?: AbortSignal): Promise<Host> {
  const uid = process.getuid?.()

  if (process.platform !== "linux" || !uid || process.geteuid?.() !== uid)
    throw new CiUnavailable("Isolated CI requires a non-root Linux runner.")

  const runtimeDirectory = `/run/user/${uid}`
  const [stagingIsPrivate, runtimeIsPrivate] = await Promise.all([
    privateDirectory(config.stagingDirectory, uid),
    privateDirectory(runtimeDirectory, uid),
  ])

  if (!stagingIsPrivate) throw new CiUnavailable("The source staging directory must be private.")

  if (!runtimeIsPrivate)
    throw new CiUnavailable(
      "Rootless Podman requires the runner account's private runtime directory.",
    )

  const host: Host = {
    uid,
    stagingDirectory: await realpath(config.stagingDirectory),
    env: {
      PATH: "/usr/sbin:/usr/bin:/sbin:/bin",
      HOME: userInfo().homedir,
      XDG_RUNTIME_DIR: runtimeDirectory,
      DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtimeDirectory}/bus`,
      CONTAINERS_CONF: "/dev/null",
    },
  }

  try {
    const info = await command(host, ["info", "--format=json"], signal)
    const { host: infoHost } = PodmanInfo.parse(JSON.parse(info.stdout))

    if (!["cpu", "memory", "pids"].every((name) => infoHost.cgroupControllers.includes(name)))
      throw new Error("CI controllers unavailable")
  } catch {
    throw new CiUnavailable(
      "Rootless Podman needs seccomp and delegated CPU, memory and PID limits.",
    )
  }

  try {
    await command(host, ["image", "exists", config.image], signal)
  } catch {
    throw new CiUnavailable("Provision the pinned CI image locally before enabling jobs.")
  }

  return host
}

function localReason(cause: unknown): string {
  if (isError(cause) && cause.name === "CiUnavailable") return cause.message

  return "Isolated CI could not prepare this run."
}

/** Check local account, Podman isolation prerequisites and the pinned image without running a job. */
export async function probeCi(
  config: CiExecutorConfig,
  signal?: AbortSignal,
): Promise<CiAvailability> {
  try {
    await checkHost(Config.parse(config), signal)

    return { ready: true }
  } catch (cause) {
    if (signal?.aborted) return { ready: false, reason: "The CI capability check was cancelled." }

    return { ready: false, reason: localReason(cause) }
  }
}

async function verifiedArchive(
  host: Host,
  source: CiExecutionInput["source"],
  signal?: AbortSignal,
): Promise<Buffer> {
  const path = join(host.stagingDirectory, source.archiveName)
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)

  try {
    const info = await file.stat()

    if (!info.isFile() || info.uid !== host.uid || (info.mode & 0o077) !== 0)
      throw new CiUnavailable("The source archive must be a private file from the source broker.")

    if (info.size === 0 || info.size > MAX_ARCHIVE_BYTES)
      throw new CiUnavailable("The source archive exceeds the CI source size limit or is empty.")

    const archive = Buffer.alloc(info.size)
    let received = 0

    while (received < archive.length) {
      signal?.throwIfAborted()

      const { bytesRead } = await file.read(archive, received, archive.length - received, received)

      if (bytesRead === 0) throw new CiUnavailable("The CI source archive changed while reading.")

      received += bytesRead
    }

    if (createHash("sha256").update(archive).digest("hex") !== source.sha256)
      throw new CiUnavailable("The CI source digest did not match the staged commit.")

    return archive
  } finally {
    await file.close()
  }
}

function containerArguments(name: string, image: string, headSha: string, hooks: string): string[] {
  const script = `umask 077
/usr/bin/tar --extract --no-same-owner --no-same-permissions --directory=/work --file=-
exec ${RECIPE}`

  return [
    ...CONTROL_ARGS,
    `--hooks-dir=${hooks}`,
    "run",
    `--name=${name}`,
    "--rm",
    "--interactive",
    "--pull=never",
    "--network=none",
    "--pid=private",
    "--ipc=private",
    "--uts=private",
    "--cgroupns=private",
    "--userns=nomap",
    "--user=65534:65534",
    "--cap-drop=all",
    "--security-opt=no-new-privileges",
    "--read-only",
    "--read-only-tmpfs=false",
    "--image-volume=ignore",
    "--http-proxy=false",
    "--env-host=false",
    "--env=CI=true",
    "--env=HOME=/tmp",
    `--env=VEX_CI_HEAD_SHA=${headSha}`,
    "--log-driver=none",
    "--systemd=false",
    "--no-healthcheck",
    "--cpus=2",
    "--memory=4g",
    "--memory-swap=4g",
    "--pids-limit=256",
    `--timeout=${JOB_TIMEOUT_SECONDS}`,
    "--tmpfs=/work:rw,nodev,nosuid,size=2g,mode=1777",
    "--tmpfs=/tmp:rw,nodev,nosuid,size=512m,mode=1777",
    "--workdir=/work",
    "--entrypoint=/bin/sh",
    image,
    "-ec",
    script,
  ]
}

function unavailable(reason: string): CiExecutionResult {
  return { kind: "unavailable", reason, output: "", truncated: false }
}

function safeOutput(bytes: Buffer, truncated: boolean): CiOutput {
  const text = redactSecrets(new TextDecoder().decode(bytes, { stream: truncated }))
  const encoded = Buffer.from(text, "utf8")

  if (encoded.length <= MAX_OUTPUT_BYTES) return { output: text, truncated }

  return {
    output: new TextDecoder().decode(encoded.subarray(0, MAX_OUTPUT_BYTES), { stream: true }),
    truncated: true,
  }
}

function execute(
  host: Host,
  args: string[],
  archive: Buffer,
  signal?: AbortSignal,
): Promise<CiExecutionResult> {
  if (signal?.aborted) return Promise.resolve({ kind: "cancelled", output: "", truncated: false })

  return new Promise((resolve) => {
    const child = spawn(PODMAN, args, { cwd: "/", env: host.env, stdio: ["pipe", "pipe", "pipe"] })
    const bytes = Buffer.alloc(MAX_OUTPUT_BYTES)
    let written = 0
    let truncated = false
    let interrupted: Interrupted | null = null
    let launchFailed = false

    const stop = (kind: Interrupted) => {
      if (interrupted) return

      interrupted = kind
      child.kill("SIGKILL")
    }

    const cancel = () => stop("cancelled")
    const timer = setTimeout(() => stop("timed_out"), JOB_TIMEOUT_SECONDS * 1000)

    const collect = (chunk: Buffer) => {
      const available = bytes.length - written

      if (chunk.length > available) truncated = true

      written += chunk.copy(bytes, written, 0, Math.min(available, chunk.length))
    }

    child.stdout.on("data", collect)
    child.stderr.on("data", collect)
    child.on("error", () => {
      launchFailed = true
    })
    child.stdin.on("error", () => undefined)
    child.once("close", (exitCode) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", cancel)

      if (interrupted) {
        return resolve({ kind: interrupted, ...safeOutput(bytes.subarray(0, written), truncated) })
      }

      if (launchFailed || exitCode === null || exitCode === 125)
        return resolve(unavailable("Podman could not start or supervise the isolated CI job."))

      return resolve({
        kind: "completed",
        exitCode,
        ...safeOutput(bytes.subarray(0, written), truncated),
      })
    })

    signal?.addEventListener("abort", cancel, { once: true })

    if (signal?.aborted) cancel()
    else child.stdin.end(archive)
  })
}

/** Run a fixed recipe against broker-verified source in a fresh offline container. */
export async function runCi(
  config: CiExecutorConfig,
  input: CiExecutionInput,
  signal?: AbortSignal,
): Promise<CiExecutionResult> {
  try {
    const trusted = Config.parse(config)
    const { headSha, source } = Input.parse(input)

    signal?.throwIfAborted()

    const host = await checkHost(trusted, signal)
    const archive = await verifiedArchive(host, source, signal)

    signal?.throwIfAborted()

    const hooks = await mkdtemp(join(host.stagingDirectory, "hooks-"))
    const name = `vex-ci-${randomUUID()}`

    try {
      const result = await execute(
        host,
        containerArguments(name, trusted.image, headSha, hooks),
        archive,
        signal,
      )

      try {
        await command(host, ["rm", "--force", "--ignore", name])
      } catch {
        // The container monitor still enforces the independent deadline if removal is unconfirmed.
        return unavailable("CI stopped, but Podman could not confirm container removal.")
      }

      return result
    } finally {
      await rmdir(hooks)
    }
  } catch (cause) {
    if (signal?.aborted) return { kind: "cancelled", output: "", truncated: false }

    return unavailable(localReason(cause))
  }
}
