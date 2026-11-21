import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * Checks `package.ts` runs before it builds a release: committed helper executables match their
 * recorded checksums, and a published macOS build has a real signing identity.
 */

/** One line of a `SHA256SUMS` file: the hex digest, then the file name. */
const SUM_LINE = /^([0-9a-f]{64}) [ *](.+)$/

/**
 * The files in `dir` whose SHA-256 differs from `dir/SHA256SUMS`, or that are missing; empty when
 * every listed file matches. Throws when the sums file is missing or lists nothing.
 */
export function checksumMismatches(dir: string): string[] {
  const listed = readFileSync(join(dir, "SHA256SUMS"), "utf8")
    .split("\n")
    .flatMap((line) => {
      const match = SUM_LINE.exec(line.trim())

      return match?.[1] && match[2] ? [{ digest: match[1], name: match[2] }] : []
    })

  if (listed.length === 0) throw new Error(`${join(dir, "SHA256SUMS")} lists no files`)

  return listed.flatMap(({ digest, name }) => {
    let actual: string

    try {
      actual = createHash("sha256")
        .update(readFileSync(join(dir, name)))
        .digest("hex")
    } catch {
      return [name]
    }

    return actual === digest ? [] : [name]
  })
}

/** How electron-builder signs the macOS app, or `refused` for a release with no identity. */
export type MacSigning = "identity" | "ad-hoc" | "refused"

/** Why a release is refused without a signing identity. */
export const UNSIGNED_RELEASE =
  "Set CSC_LINK or CSC_NAME to a Developer ID before publishing Vex for macOS."

/**
 * The macOS signing to use: the configured Developer ID (`CSC_LINK` or `CSC_NAME`), or an ad-hoc
 * signature for a local build. Publishing never falls back to ad hoc (`refused`): users would
 * download an app Gatekeeper refuses and whose updates cannot be verified.
 */
export function macSigning(
  env: Readonly<Record<string, string | undefined>>,
  publish: boolean,
): MacSigning {
  if (env.CSC_LINK || env.CSC_NAME) return "identity"

  return publish ? "refused" : "ad-hoc"
}
