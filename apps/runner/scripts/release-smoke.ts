import assert from "node:assert/strict"
import { createHash, generateKeyPairSync, sign } from "node:crypto"
import { chmod, mkdir, mkdtemp, readlink, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"

import { releaseMetadata } from "./release-auth"

const home = await mkdtemp(join(tmpdir(), "vex-release-smoke-"))
const remote = join(home, "release")
const runner = join(home, ".vex", "runner")
const archive = join(remote, "vex-runner.tar.gz")
const checksum = join(remote, "release.sha256")
const manifest = join(remote, "release.json")
const signature = join(remote, "release.sig")
const state = join(runner, "signed-release.json")
const downloads = join(home, "downloaded")
const env = { HOME: home, PATH: `${join(home, "bin")}${delimiter}${process.env.PATH ?? ""}` }
const fixture = generateKeyPairSync("ed25519")
const wrongKey = generateKeyPairSync("ed25519")

async function run(args: string[], input = "") {
  const child = Bun.spawn(args, { env, stdin: new Blob([input]), stdout: "pipe", stderr: "pipe" })
  const [status, output, error] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])

  return { status, output, error }
}

function invokeSigner(index: number, version: string, key = fixture.privateKey) {
  return run(
    [
      process.execPath,
      "--no-env-file",
      join(import.meta.dir, "sign-release.ts"),
      remote,
      `${index}`,
      version,
    ],
    key.export({ type: "pkcs8", format: "pem" }),
  )
}

async function signRelease(index: number, version: string, key = fixture.privateKey) {
  const result = await invokeSigner(index, version, key)

  assert.equal(result.status, 0, result.error)
}

async function signUnchecked(index: number, version: string, digest: string) {
  const metadata = releaseMetadata(index, version, digest)
  const detached = sign(null, Buffer.from(metadata), fixture.privateKey).toString("base64")

  await Bun.write(manifest, metadata)
  await Bun.write(signature, `${detached}\n`)
}

function check() {
  return run([
    process.execPath,
    "--no-env-file",
    join(import.meta.dir, "release-auth.ts"),
    "check",
    runner,
    manifest,
    signature,
    archive,
  ])
}

function update() {
  return run([
    "/bin/bash",
    join(import.meta.dir, "install.sh"),
    "https://fixture.invalid",
    "--update-only",
  ])
}

try {
  const source = join(home, "source")
  const bin = join(home, "bin")

  await Promise.all([mkdir(source), mkdir(remote), mkdir(runner, { recursive: true }), mkdir(bin)])
  await Bun.write(
    join(source, "main.js"),
    'if (process.argv[2] === "--version") console.log("1.2.3")\n',
  )
  await Bun.write(join(source, "install.sh"), "#!/bin/bash\n")
  await Bun.write(join(source, "vex"), "#!/bin/bash\n")
  await Bun.write(join(source, "release-version"), "1.2.3\n")
  await chmod(join(source, "vex"), 0o700)

  const packed = Bun.spawnSync(
    ["tar", "-czf", "-", "main.js", "install.sh", "vex", "release-version"],
    { cwd: source, env },
  )

  assert.equal(packed.exitCode, 0, packed.stderr.toString())

  const archiveBytes = packed.stdout
  const digest = createHash("sha256").update(archiveBytes).digest("hex")

  await Bun.write(archive, archiveBytes)
  await Bun.write(checksum, `${digest}\n`)
  await Bun.write(
    join(bin, "curl"),
    `#!/bin/bash
set -eu
target=''
while (( $# > 1 )); do
  case $1 in
    --disable|-fsS) shift ;;
    -o) target=$2; shift 2 ;;
    --proto|--retry|--connect-timeout|--max-time|--max-filesize) shift 2 ;;
    *) exit 1 ;;
  esac
done
[[ $1 == https://fixture.invalid/runner/* && -n $target ]]
item=\${1##*/}
printf '%s\n' "$item" >>"$HOME/downloaded"
cp "$HOME/release/$item" "$target"
`,
  )
  await chmod(join(bin, "curl"), 0o700)

  await signRelease(20, "1.2.3")
  assert.notEqual((await check()).status, 0)

  const testTrust = {
    publicKey: fixture.publicKey.export({ type: "spki", format: "pem" }),
    minimumSequence: 20,
  }

  await Bun.write(join(runner, "release-trust.json"), JSON.stringify(testTrust))
  assert.equal((await check()).status, 0)

  assert.notEqual((await invokeSigner(20, "1.2.4")).status, 0)
  await signUnchecked(20, "1.2.4", digest)
  assert.notEqual((await check()).status, 0)
  await signRelease(20, "1.2.3")

  if (process.platform !== "win32" && process.getuid?.()) {
    const originalSignature = await Bun.file(signature).text()

    // HTTP and app-origin data never establish trust. Fail before downloading executable bytes.
    await rm(signature)
    assert.notEqual((await update()).status, 0)
    assert.equal((await Bun.file(downloads).text()).includes("vex-runner.tar.gz"), false)

    await signRelease(20, "1.2.3", wrongKey.privateKey)
    assert.notEqual((await update()).status, 0)
    assert.equal((await Bun.file(downloads).text()).includes("vex-runner.tar.gz"), false)

    await Bun.write(signature, originalSignature)
    await Bun.write(archive, "altered fixture archive")
    assert.notEqual((await check()).status, 0)
    assert.notEqual((await update()).status, 0)
    assert.equal(await Bun.file(state).exists(), false)

    await Bun.write(archive, archiveBytes)

    const installed = await update()

    assert.equal(installed.status, 0, installed.output + installed.error)
    assert.equal(await readlink(join(runner, "current")), digest)
    assert.match(await Bun.file(state).text(), /"sequence":20/)
    assert.match((await update()).output, /Vex is up to date/)
  }

  await signRelease(19, "1.2.3")
  assert.notEqual((await check()).status, 0)

  if (await Bun.file(state).exists()) {
    await signUnchecked(20, "1.2.4", digest)
    assert.notEqual((await check()).status, 0)

    await signUnchecked(21, "1.2.2", digest)
    assert.notEqual((await check()).status, 0)

    await signRelease(21, "1.2.3")
    assert.equal((await check()).status, 0)

    const renewed = await update()

    assert.equal(renewed.status, 0, renewed.output + renewed.error)
    assert.match(renewed.output, /Vex is up to date/)
    assert.match(await Bun.file(state).text(), /"sequence":21/)
  }

  await Bun.write(manifest, (await Bun.file(manifest).text()).replace('"1.2.3"', '"1.2.5"'))
  assert.notEqual((await check()).status, 0)
  console.log("PASS runner release signatures, tamper checks, and rollback refusal")
} finally {
  await rm(home, { recursive: true, force: true })
}
