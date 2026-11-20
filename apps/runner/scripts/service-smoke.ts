import assert from "node:assert/strict"
import { chmod, mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const source = join(import.meta.dir, "../src/main.ts")

async function checkScopedCi() {
  const home = await mkdtemp(join(tmpdir(), "vex-cli-ci-smoke-"))
  const token = `vci_475d1650-1daa-4f41-9554-21aa32dd9e22.${"a".repeat(43)}`
  const args = [
    process.execPath,
    "--no-env-file",
    source,
    "ci",
    "--image",
    `sha256:${"0".repeat(64)}`,
  ]
  const env = { HOME: home, USERPROFILE: home }

  async function expectRejected(flags: string[], input: string, reason: RegExp) {
    const child = Bun.spawn([...args, ...flags], {
      env,
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "pipe",
    })
    const [output, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])

    assert.equal(code, 1)
    assert.match(error, reason)
    assert.equal((output + error).includes(token), false)
  }

  try {
    const scoped = ["--once", "--token-stdin"]

    await expectRejected(["--token-stdin"], token, /Use --once/)
    await expectRejected([...scoped, token], "", /Invalid Vex CI options/)
    await expectRejected(scoped, "", /Invalid CI job token/)
    await expectRejected(scoped, `${token}\n\n`, /Invalid CI job token/)

    for (const url of [
      "http://127.0.0.1",
      "https://user:pass@fixture.invalid",
      "https://fixture.invalid/a/..",
      "https://fixture.invalid?token=never",
      "https://fixture.invalid#fragment",
    ]) {
      await expectRejected([...scoped, "--url", url], token, /Use an HTTPS origin/)
    }

    // The synthetic image cannot pass local preflight. A valid token reaches that check without
    // loading a pairing or contacting a broker.
    await expectRejected(
      [...scoped, "--url", "https://fixture.invalid"],
      `${token}\r\n`,
      /Isolated CI requires|Rootless Podman requires|Rootless Podman needs|Provision the pinned CI image/,
    )
    await expectRejected(["--once"], "", /Run the Vex installer to pair this computer/)
    assert.equal(await Bun.file(join(home, ".vex/runner.json")).exists(), false)
    console.log("PASS scoped CI reads only standard input and reaches preflight without pairing")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

await checkScopedCi()

if (process.platform !== "darwin") {
  console.log("The launchd install smoke runs on macOS.")
  process.exit(0)
}

const launchctl = `#!/bin/sh
set -eu
case "$1" in
  print) [ "$(basename "$2")" = "$VEX_FIXTURE_ACTIVE" ] && [ ! -e "$HOME/stopped" ] ;;
  bootout) touch "$HOME/stopped" ;;
  bootstrap)
    if grep -q '/previous/vex' "$3"; then touch "$HOME/restored"; exit 0; fi
    exit 1 ;;
  *) exit 1 ;;
esac
`

for (const label of ["dev.kriya.runner", "dev.vex.runner"]) {
  const home = await mkdtemp(join(tmpdir(), "vex-launchd-smoke-"))

  try {
    const bin = join(home, "bin")
    const services = join(home, "Library/LaunchAgents")
    const file = join(services, label + ".plist")
    const workspace = join(home, "Existing workspace")
    const plist = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>ProgramArguments</key><array><string>/previous/vex</string><string>--root</string><string>${workspace}</string></array></dict></plist>`
    const pairing = {
      url: "https://fixture.example.test",
      userId: "fixture",
      runnerId: "launchd-smoke",
      secret: "synthetic",
      name: "Fixture",
    }

    await mkdir(bin)
    await mkdir(services, { recursive: true })
    await mkdir(join(home, ".vex"))
    await Bun.write(file, plist)
    await Bun.write(join(home, ".vex/runner.json"), JSON.stringify(pairing))
    await Bun.write(join(bin, "launchctl"), launchctl)
    await chmod(join(bin, "launchctl"), 0o700)

    const child = Bun.spawn([process.execPath, "--no-env-file", source, "install"], {
      env: {
        HOME: home,
        PATH: bin + ":" + (process.env.PATH ?? "/usr/bin:/bin"),
        VEX_FIXTURE_ACTIVE: label,
      },
      stdout: "pipe",
      stderr: "pipe",
    })
    const [output, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])

    assert.equal(code, 1, output + error)
    assert.match(error, /Could not start the runner login service/)
    assert.equal(await readFile(file, "utf8"), plist)
    assert.equal(await Bun.file(join(home, "restored")).exists(), true)
    console.log(`PASS failed launchd install restores ${label}`)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
