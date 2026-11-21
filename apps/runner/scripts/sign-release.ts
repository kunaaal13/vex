import { createHash, createPrivateKey, sign } from "node:crypto"
import { join } from "node:path"

import { checkArchiveVersion, releaseMetadata } from "./release-auth"

const [directory, sequence, version] = process.argv.slice(2)

if (!directory || !sequence || !version || !/^[1-9][0-9]*$/.test(sequence))
  throw new Error("Usage: sign-release.ts <release-directory> <sequence> <version> (PEM on stdin)")

if (process.stdin.isTTY) throw new Error("Supply the Ed25519 signing key on stdin.")

const archivePath = join(directory, "vex-runner.tar.gz")
const archive = await Bun.file(archivePath).bytes()
const digest = createHash("sha256").update(archive).digest("hex")
const expected = await Bun.file(join(directory, "release.sha256")).text()

if (expected.trim() !== digest) throw new Error("The built runner archive and checksum differ.")

const metadata = releaseMetadata(Number(sequence), version, digest)

checkArchiveVersion(archivePath, version)

const key = createPrivateKey(await Bun.stdin.text())

if (key.asymmetricKeyType !== "ed25519") throw new Error("The signing key must use Ed25519.")

const signature = sign(null, Buffer.from(metadata), key).toString("base64")

await Bun.write(join(directory, "release.json"), metadata)
await Bun.write(join(directory, "release.sig"), `${signature}\n`)
