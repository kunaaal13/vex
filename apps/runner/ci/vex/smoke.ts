import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtemp, open, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { runCi } from "@vex/runner/ci"

const image = process.env.VEX_CI_E2E_IMAGE

assert.ok(image, "Set VEX_CI_E2E_IMAGE to the built Vex CI image ID.")

const headSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()
const stagingDirectory = await mkdtemp(join(tmpdir(), "vex-native-ci-smoke-"))
const archiveName = "source.tar"
const archivePath = join(stagingDirectory, archiveName)

try {
  const archive = await open(archivePath, "wx", 0o600)

  try {
    execFileSync("git", ["archive", "--format=tar", "--prefix=vex/", headSha], {
      stdio: ["ignore", archive.fd, "inherit"],
    })
  } finally {
    await archive.close()
  }

  const bytes = await readFile(archivePath)
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  const result = await runCi(
    { image, stagingDirectory },
    { headSha, source: { archiveName, sha256 } },
  )

  if (result.kind === "unavailable") console.error(result.reason)

  if (result.output) console.log(result.output)

  assert.equal(result.kind, "completed")
  assert.equal(result.exitCode, 0)
  console.log(`Vex native CI verified ${headSha} in the isolated image.`)
} finally {
  await rm(stagingDirectory, { recursive: true, force: true })
}
