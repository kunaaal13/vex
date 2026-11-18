import { createHmac } from "node:crypto"
import type { IncomingHttpHeaders } from "node:http"

import { LAUNCH_CHALLENGE_HEADER, LAUNCH_PROOF_HEADER } from "./urls"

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

/** The headers a dev server receives. */
interface ChallengeSource {
  headers: IncomingHttpHeaders
}

/** Where it writes the proof it answers with. */
interface ProofSink {
  setHeader: (name: string, value: string) => unknown
}

/**
 * Answers a request's challenge with the launch proof, so the app can tell this dev server from
 * one that takes the port later. A request that asks nothing is answered with nothing.
 */
export function proveChallenge(request: ChallengeSource, response: ProofSink, key: string): void {
  const asked = request.headers[LAUNCH_CHALLENGE_HEADER]
  const challenge = Array.isArray(asked) ? asked[0] : asked

  if (challenge) response.setHeader(LAUNCH_PROOF_HEADER, launchProof(key, challenge))
}
