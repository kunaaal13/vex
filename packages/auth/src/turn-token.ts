import { isInteger, isNumber, isObject, isString, isUndefined } from "@kriyabot/shared/guards"

/** Who a gateway call acts for: one running turn of one bot. */
export interface TurnClaims {
  userId: string
  botId: number
  threadId: number
  turnId: number
  /** Expiry, epoch milliseconds. */
  exp: number
}

/** How long a turn token lives; a turn that runs longer gets a fresh one. */
export const TURN_TOKEN_TTL_MS = 30 * 60_000

const encoder = new TextEncoder()

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"))

  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index++) bytes[index] = binary.codePointAt(index) ?? 0

  return bytes
}

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  )
}

/** `base64url(claims JSON).base64url(HMAC-SHA256)`, signed with `GATEWAY_SECRET`. */
export async function mintTurnToken(secret: string, claims: TurnClaims): Promise<string> {
  const payload = toBase64Url(encoder.encode(JSON.stringify(claims)))

  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(payload))

  return `${payload}.${toBase64Url(new Uint8Array(signature))}`
}

function parseClaims(value: unknown): TurnClaims | null {
  if (!isObject(value)) return null

  const { userId, botId, threadId, turnId, exp } = value

  if (!isString(userId) || !isNumber(exp)) return null

  if (![botId, threadId, turnId].every((id) => isInteger(id))) return null

  return { userId, botId: Number(botId), threadId: Number(threadId), turnId: Number(turnId), exp }
}

/** The token's claims if the signature holds and it has not expired; otherwise null. */
export async function verifyTurnToken(
  secret: string,
  token: string,
  now: number,
): Promise<TurnClaims | null> {
  const [payload, signature, extra] = token.split(".")

  if (!payload || !signature || !isUndefined(extra)) return null

  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromBase64Url(signature),
      encoder.encode(payload),
    )

    if (!valid) return null

    const claims = parseClaims(JSON.parse(new TextDecoder().decode(fromBase64Url(payload))))

    return claims && claims.exp > now ? claims : null
  } catch {
    return null
  }
}
