import { createHash } from "node:crypto"
import { chmod, copyFile, mkdtemp, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const runner = join(import.meta.dirname, "..")
const runtime = join(runner, "..", "desktop", "runtime")
const out = resolve(process.argv[2] ?? join(runner, "dist"))
const staging = await mkdtemp(join(tmpdir(), "vex-runner-"))
const files = ["main.js", "package.json", "bun.lock", "install.sh", "vex"]

try {
  const result = await Bun.build({
    entrypoints: [join(runner, "src", "main.ts")],
    outdir: staging,
    target: "bun",
  })

  if (!result.success) throw new AggregateError(result.logs, "Could not bundle the runner")

  await Promise.all(
    ["package.json", "bun.lock"].map((file) => copyFile(join(runtime, file), join(staging, file))),
  )
  await copyFile(join(runner, "scripts", "install.sh"), join(staging, "install.sh"))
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
  const installer = await Bun.file(join(runner, "scripts", "install.sh")).text()

  await Bun.write(join(out, "vex-runner.tar.gz"), gzip)
  await Bun.write(join(out, "release.sha256"), `${sha256}\n`)
  await Bun.write(join(out, "install.sh"), installer.replace("VEX_RUNNER_ARCHIVE_SHA256", sha256))
} finally {
  await rm(staging, { recursive: true, force: true })
}
