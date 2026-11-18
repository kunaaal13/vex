import { createHmac } from "node:crypto"

/**
 * Whether a dev server's answer proves it is the one this launch started: a keyed hash of the
 * challenge this request asked with. A launch without a key proves nothing, and is refused.
 */
export function provesLaunch(key: string | null, challenge: string, proof: string | null): boolean {
  if (!key) return false

  return proof === createHmac("sha256", key).update(challenge).digest("hex")
}

/** The proof a dev server answers a challenge with, for the launch holding `key`. */
export function launchProof(key: string, challenge: string): string {
  return createHmac("sha256", key).update(challenge).digest("hex")
}
