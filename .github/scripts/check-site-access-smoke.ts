import assert from "node:assert/strict"
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const directory = await mkdtemp(join(tmpdir(), "vex-site-access-"))
const script = join(import.meta.dir, "check-site-access.sh")
const deployment = join(import.meta.dir, "deploy-site-release.sh")
const waitlist = "https://tryvex.cc/#waitlist"
const checkout = "https://app.tryvex.cc/welcome"
const marker = "fixture curl called"

try {
  const curl = join(directory, "curl")

  await writeFile(
    curl,
    `#!/bin/bash
set -eu
echo '${marker}' >&2
[[ "$1" == --disable ]]
[[ "\${*: -1}" == https://tryvex.cc/welcome ]]
case "$*" in
  *' --no-location '*) ;;
  *) exit 2 ;;
esac
printf '%s\\n%s' "$FIXTURE_STATUS" "$FIXTURE_REDIRECT"
`,
  )
  await chmod(curl, 0o700)

  const bunx = join(directory, "bunx")

  await writeFile(bunx, "#!/bin/bash\nprintf '%s\\n' \"$@\"\n")
  await chmod(bunx, 0o700)

  function verify(
    label: string,
    mode: string,
    status: string,
    redirect: string,
    expectedExit: number,
    shouldProbe: boolean,
    ...args: string[]
  ) {
    const result = Bun.spawnSync(["bash", script, ...args], {
      env: {
        PATH: `${directory}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        VEX_EXPECTED_SITE_MODE: mode,
        FIXTURE_STATUS: status,
        FIXTURE_REDIRECT: redirect,
      },
    })
    const error = result.stderr.toString()

    assert.equal(result.exitCode, expectedExit, `${label}: ${error}`)
    assert.equal(error.includes(marker), shouldProbe, label)
  }

  verify("explicit mode check uses no network", "checkout", "", "", 0, false, "--config-only")
  verify("missing mode stops before network", "", "302", waitlist, 1, false)
  verify("unknown mode stops before network", "unknown", "302", checkout, 1, false, "--config-only")
  verify("configured waitlist", "waitlist", "302", waitlist, 0, true)
  verify("configured checkout", "checkout", "302", checkout, 0, true)
  verify("does not accept a different mode's redirect", "checkout", "302", waitlist, 1, true)
  verify("does not accept a different status", "checkout", "200", checkout, 1, true)
  verify("requires a redirect", "waitlist", "302", "", 1, true)

  for (const mode of ["waitlist", "checkout", "unknown"]) {
    const result = Bun.spawnSync(["bash", deployment, "--dry-run"], {
      env: {
        PATH: `${directory}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        VEX_EXPECTED_SITE_MODE: mode,
      },
    })

    if (mode === "unknown") {
      assert.equal(result.exitCode, 1)
      assert.equal(result.stdout.toString(), "")
    } else {
      assert.equal(result.exitCode, 0, result.stderr.toString())
      assert.deepEqual(result.stdout.toString().trim().split("\n"), [
        "--no-install",
        "wrangler",
        "deploy",
        ".wrangler/release/index.js",
        "--config",
        "wrangler.toml",
        "--no-bundle",
        "--keep-vars",
        "--var",
        `VEX_SITE_MODE:${mode}`,
        "--dry-run",
      ])
    }
  }

  process.stdout.write(
    "PASS public site deployment mode and access smoke in both configured modes\n",
  )
} finally {
  await rm(directory, { recursive: true, force: true })
}
