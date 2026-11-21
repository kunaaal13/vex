import { createHash, createPublicKey, verify } from "node:crypto"
import { rename, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { isInteger, isObject, isString } from "@vex/core/utils/guards"

const VERSION = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/
const DIGEST = /^[0-9a-f]{64}$/
const SIGNATURE = /^[A-Za-z0-9+/]{86}==\n?$/
const MAX_METADATA_BYTES = 8_192

interface Release {
  schema: 1
  sequence: number
  version: string
  sha256: string
}

function sequence(value: unknown): value is number {
  return isInteger(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER
}

export function isReleaseVersion(value: unknown): value is string {
  return isString(value) && value.length <= 48 && value.trim() === value && VERSION.test(value)
}

function parseRelease(value: unknown): Release {
  if (!isObject(value)) throw new Error("Invalid Vex release metadata.")

  const { schema, sequence: index, version, sha256 } = value

  if (
    schema !== 1 ||
    !sequence(index) ||
    !isReleaseVersion(version) ||
    !isString(sha256) ||
    sha256.length !== 64 ||
    !DIGEST.test(sha256)
  )
    throw new Error("Invalid Vex release metadata.")

  return { schema, sequence: index, version, sha256 }
}

/** Build the same metadata format accepted by the local verifier. */
export function releaseMetadata(index: number, version: string, digest: string): string {
  const release = parseRelease({ schema: 1, sequence: index, version, sha256: digest })

  return `${JSON.stringify(release)}\n`
}

/** Read only the packaged version marker; do not unpack or execute the runner. */
export function checkArchiveVersion(archive: Uint8Array, version: string): void {
  // Use the hashed bytes directly. GNU tar treats a Windows drive letter as a remote host.
  const marker = Bun.spawnSync(["tar", "-xOzf", "-", "release-version"], {
    stdin: archive,
    stderr: "ignore",
  })

  if (marker.exitCode !== 0 || marker.stdout.toString() !== `${version}\n`)
    throw new Error("The Vex runner version differs from its archive.")
}

async function metadata(path: string): Promise<Buffer> {
  const file = Bun.file(path)
  const stat = await file.stat()

  if (!stat.isFile() || stat.size > MAX_METADATA_BYTES)
    throw new Error("Invalid Vex release metadata file.")

  const bytes = await file.bytes()

  if (bytes.length > MAX_METADATA_BYTES) throw new Error("Invalid Vex release metadata file.")

  return Buffer.from(bytes)
}

function olderVersion(candidate: string, installed: string): boolean {
  const previous = installed.split(".")

  for (const [index, part] of candidate.split(".").entries()) {
    const prior = previous[index] ?? "0"

    if (part !== prior) return BigInt(part) < BigInt(prior)
  }

  return false
}

/** Verify signed bytes with the independently installed key and the local release floor. */
export async function verifyRelease(home: string, manifest: string, signature: string) {
  const trustBytes = await metadata(join(home, "release-trust.json"))
  const trust: unknown = JSON.parse(trustBytes.toString("utf8"))

  if (
    !isObject(trust) ||
    !isString(trust.publicKey) ||
    !/^-----BEGIN PUBLIC KEY-----\r?\n/.test(trust.publicKey) ||
    !sequence(trust.minimumSequence)
  )
    throw new Error("Invalid local Vex release trust.")

  const key = createPublicKey(trust.publicKey)
  const releaseBytes = await metadata(manifest)
  const detached = (await metadata(signature)).toString("utf8")
  const signed = Buffer.from(detached.trimEnd(), "base64")

  if (
    key.asymmetricKeyType !== "ed25519" ||
    !SIGNATURE.test(detached) ||
    signed.toString("base64") !== detached.trimEnd() ||
    !verify(null, releaseBytes, key, signed)
  )
    throw new Error("The Vex release signature could not be verified.")

  const candidate = parseRelease(JSON.parse(releaseBytes.toString("utf8")))

  if (candidate.sequence < trust.minimumSequence)
    throw new Error("Vex refused a release older than the pinned minimum.")

  const state = join(home, "signed-release.json")
  const previous = await metadata(state).catch((cause) => {
    if (isObject(cause) && cause.code === "ENOENT") return null

    throw cause
  })

  let recorded = false

  if (previous) {
    const accepted = parseRelease(JSON.parse(previous.toString("utf8")))

    if (candidate.sequence < accepted.sequence || olderVersion(candidate.version, accepted.version))
      throw new Error("Vex refused a release rollback.")

    if (
      candidate.sequence === accepted.sequence &&
      (candidate.sha256 !== accepted.sha256 || candidate.version !== accepted.version)
    )
      throw new Error("Vex refused a conflicting release at the current sequence.")

    if (candidate.sha256 === accepted.sha256) {
      if (candidate.version !== accepted.version)
        throw new Error("Vex refused a conflicting version for the installed archive.")

      recorded = true
    }
  }

  return { release: candidate, recorded }
}

async function verifyOrRecord(): Promise<void> {
  const [command, home, manifest, signature, temporary] = process.argv.slice(2)

  if (!home || !manifest || !signature) throw new Error("Missing Vex release verifier paths.")

  const { release, recorded } = await verifyRelease(home, manifest, signature)

  if (command === "verify") {
    console.log(`${release.sha256} ${release.version} ${recorded ? "recorded" : "new"}`)

    return
  }

  if (command === "check" && temporary) {
    const bytes = await Bun.file(temporary).bytes()
    const digest = createHash("sha256").update(bytes).digest("hex")

    if (digest !== release.sha256)
      throw new Error("The Vex runner archive differs from its signature.")

    checkArchiveVersion(bytes, release.version)

    return
  }

  if (command !== "record" || !temporary) throw new Error("Invalid Vex release verifier command.")

  await writeFile(temporary, `${JSON.stringify(release)}\n`, { flag: "wx", mode: 0o600 })
  await rename(temporary, join(home, "signed-release.json"))
}

if (import.meta.main) {
  try {
    await verifyOrRecord()
  } catch {
    console.error(
      "Could not verify or record the Vex release. Check the local trust and release sequence.",
    )
    process.exitCode = 1
  }
}
