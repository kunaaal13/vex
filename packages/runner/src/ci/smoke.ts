import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { type CiExecutionInput, probeCi, runCi } from "./executor"

const image = process.env.VEX_CI_E2E_IMAGE

if (!image) {
  console.log("Skipped Linux CI smoke. Set VEX_CI_E2E_IMAGE to the prepared fixture image ID.")
  process.exit(0)
}

const headSha = "0123456789abcdef0123456789abcdef01234567"
const directory = await mkdtemp(join(tmpdir(), "vex-ci-e2e-"))
const stagingDirectory = join(directory, "staging")
const files = join(directory, "files")
const config = { image, stagingDirectory }

async function staged(scenario: string): Promise<CiExecutionInput> {
  await writeFile(join(files, "scenario"), scenario)

  const archiveName = `${scenario}.tar`
  const archivePath = join(stagingDirectory, archiveName)

  execFileSync("/usr/bin/tar", ["-cf", archivePath, "-C", files, "expected-sha", "scenario"])
  await chmod(archivePath, 0o600)

  const bytes = await readFile(archivePath)
  const sha256 = createHash("sha256").update(bytes).digest("hex")

  return { headSha, source: { archiveName, sha256 } }
}

try {
  await mkdir(stagingDirectory, { mode: 0o700 })
  await mkdir(files, { mode: 0o700 })
  await writeFile(join(files, "expected-sha"), headSha)
  process.env.VEX_CI_TEST_HOST_SECRET = "fixture-sentinel-never-a-credential"

  const ready = await probeCi(config)

  assert.ok(ready.ready, ready.ready ? "" : ready.reason)

  const input = await staged("success")
  const success = await runCi(config, input)

  assert.deepEqual(success, {
    kind: "completed",
    exitCode: 0,
    output: "Vex CI fixture started\n",
    truncated: false,
  })

  const stale = await runCi(config, {
    ...input,
    source: { ...input.source, sha256: "0".repeat(64) },
  })

  assert.equal(stale.kind, "unavailable")
  assert.equal(stale.output, "")

  const failed = await runCi(config, await staged("failed"))

  assert.equal(failed.kind, "completed")
  assert.equal(failed.exitCode, 7)

  const overflow = await runCi(config, await staged("overflow"))

  assert.equal(overflow.kind, "completed")
  assert.equal(overflow.exitCode, 0)
  assert.equal(overflow.truncated, true)
  assert.ok(Buffer.byteLength(overflow.output) <= 128 * 1024)

  const cancelSource = await staged("cancel")
  const cancelled = await runCi(config, cancelSource, AbortSignal.timeout(5_000))

  assert.equal(cancelled.kind, "cancelled")
  assert.match(cancelled.output, /Vex CI fixture started/)
  console.log("Passed isolated CI smoke, including source digest, output cap and cancellation.")
} finally {
  delete process.env.VEX_CI_TEST_HOST_SECRET
  await rm(directory, { recursive: true, force: true })
}
