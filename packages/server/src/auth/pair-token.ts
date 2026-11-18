import { isUndefined } from "@vex/core/utils/guards"

import { hmacMatches, hmacSignature } from "./hmac"

/** A pairing token's routing identity: the account, and the one-time code it spends. */
export interface PairToken {
  userId: string
  code: string
}

/** What the signature covers, so a pairing token is not a signature over any other value. */
const purpose = "vex-runner-pair"

/**
 * `<userId>.<code>.<signature>`: a pairing token whose user id the Worker can trust before it
 * wakes a Durable Object. The code itself is still one-time and spent inside the hub.
 */
export async function mintPairToken(secret: string, userId: string, code: string): Promise<string> {
  const signature = await hmacSignature(secret, `${purpose}.${userId}.${code}`)

  return `${userId}.${code}.${signature}`
}

/** The token's user and code when its signature holds; otherwise null. */
export async function verifyPairToken(secret: string, token: string): Promise<PairToken | null> {
  const [userId, code, signature, extra] = token.split(".")

  if (!userId || !code || !signature || !isUndefined(extra)) return null

  const valid = await hmacMatches(secret, `${purpose}.${userId}.${code}`, signature)

  return valid ? { userId, code } : null
}
