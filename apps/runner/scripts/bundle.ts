import { createHash } from "node:crypto"
import { chmod, copyFile, mkdir, mkdtemp, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { isObject, isString } from "@vex/core/utils/guards"
import { ADAPTER_PACKAGES } from "@vex/runner/adapter"

import { isReleaseVersion } from "./release-auth"

const runner = join(import.meta.dirname, "..")
const runtime = join(runner, "..", "desktop", "runtime")
const out = resolve(process.argv[2] ?? join(runner, "dist"))
const staging = await mkdtemp(join(tmpdir(), "vex-runner-"))
const files = ["main.js", "package.json", "install.sh", "vex", "release-version"]

/** The installers published beside the archive: POSIX shells, and PowerShell on Windows. */
const installers = ["install.sh", "install.ps1"]

/** The token in each installer that the archive's digest replaces. */
const digestPlaceholder = "VEX_RUNNER_ARCHIVE_SHA256"
const verifierPlaceholder = "VEX_RUNNER_RELEASE_AUTH_SOURCE"

async function bundledInstaller(installer: string, verifier: string): Promise<string> {
  const template = await Bun.file(join(runner, "scripts", installer)).text()

  if (!template.includes(digestPlaceholder) || !template.includes(verifierPlaceholder))
    throw new Error(`Missing release metadata fields in ${installer}`)

  return template.replace(verifierPlaceholder, () => verifier.trimEnd())
}

async function stageRuntime(): Promise<void> {
  const lock: unknown = Bun.JSONC.parse(await Bun.file(join(runtime, "bun.lock")).text())

  if (!isObject(lock)) throw new Error("Could not read the runner runtime lockfile")

  const workspaces = lock["workspaces"]
  const root = isObject(workspaces) ? workspaces[""] : null
  const versions = isObject(root) ? root["dependencies"] : null

  if (!isObject(versions)) throw new Error("Could not read the pinned runner adapter versions")

  // Older installers run a frozen install at the archive root before starting this runner.
  await Bun.write(join(staging, "package.json"), '{"name":"vex-runner","private":true}\n')

  for (const [engine, adapter] of Object.entries(ADAPTER_PACKAGES)) {
    const version = versions[adapter]

    if (!isString(version)) throw new Error(`No pinned version for ${adapter}`)

    const folder = `runtime/${engine}`
    const manifest = { name: `vex-runner-${engine}`, dependencies: { [adapter]: version } }
    const scopedLock = { ...lock, workspaces: { "": manifest } }

    await mkdir(join(staging, folder), { recursive: true })
    await Bun.write(join(staging, folder, "package.json"), JSON.stringify(manifest))
    await Bun.write(join(staging, folder, "bun.lock"), JSON.stringify(scopedLock))
    files.push(`${folder}/package.json`, `${folder}/bun.lock`)
  }
}

try {
  const result = await Bun.build({
    entrypoints: [join(runner, "src", "main.ts")],
    outdir: staging,
    target: "bun",
  })

  if (!result.success) throw new AggregateError(result.logs, "Could not bundle the runner")

  // Record the executable's version during the build. The signer and deploy job read it as data.
  const built = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    join(staging, "main.js"),
    "--version",
  ])

  if (built.exitCode !== 0) throw new Error("Could not read the built runner version.")

  const version = built.stdout.toString().trim()

  if (!isReleaseVersion(version)) throw new Error("Invalid built runner version.")

  await Bun.write(join(staging, "release-version"), `${version}\n`)

  const auth = await Bun.build({
    entrypoints: [join(runner, "scripts", "release-auth.ts")],
    target: "bun",
    minify: true,
  })
  const verifier = auth.outputs[0]

  if (!auth.success || !verifier)
    throw new AggregateError(auth.logs, "Could not bundle release auth")

  const verifierSource = await verifier.text()

  await stageRuntime()
  await Bun.write(join(staging, "install.sh"), await bundledInstaller("install.sh", verifierSource))
  await copyFile(join(runner, "scripts", "vex"), join(staging, "vex"))
  await chmod(join(staging, "vex"), 0o700)
  await Promise.all(files.map((file) => utimes(join(staging, file), 0, 0)))

  // List the files explicitly so local installs and credentials cannot enter an archive.
  const archive = Bun.spawnSync(
    ["tar", "--format=ustar", "--no-xattrs", "-cf", "-", "-C", staging, ...files],
    {
      env: { ...process.env, COPYFILE_DISABLE: "1" },
      stderr: "inherit",
    },
  )

  if (archive.exitCode !== 0) throw new Error("Could not archive the runner")

  const gzip = Bun.gzipSync(Uint8Array.from(archive.stdout))
  const sha256 = createHash("sha256").update(gzip).digest("hex")

  await Bun.write(join(out, "vex-runner.tar.gz"), gzip)
  await Bun.write(join(out, "release.sha256"), `${sha256}\n`)
  await Promise.all(
    ["release.json", "release.sig"].map((file) => rm(join(out, file), { force: true })),
  )

  for (const installer of installers) {
    const script = await bundledInstaller(installer, verifierSource)

    await Bun.write(join(out, installer), script.replace(digestPlaceholder, sha256))
  }
} finally {
  await rm(staging, { recursive: true, force: true })
}
