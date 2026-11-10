/**
 * Webhook signatures, pure (Web Crypto only, no I/O): an optional HMAC-SHA256 of the raw body made
 * with the webhook's signing secret, sent GitHub-style as `sha256=<hex>`.
 */

/** Headers a signature may arrive in: GitHub's, then Kriya's own for any other sender. */
export const SIGNATURE_HEADERS = ["x-hub-signature-256", "x-kriya-signature"] as const

/** Every signing secret starts with this, so it is recognisable when pasted somewhere it should not be. */
export const SIGNING_SECRET_PREFIX = "whsec_"

/** How a delivery's signature checked out. */
export type SignatureCheck = "valid" | "missing" | "invalid"

/** The signature a delivery carries, from the first signature header that has one. */
export function signatureHeader(headers: Headers): string | null {
  for (const name of SIGNATURE_HEADERS) {
    const value = headers.get(name)?.trim()

    if (value) return value.slice(0, 200)
  }

  return null
}

function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2)

  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }

  return bytes
}

/**
 * Whether `header` (`sha256=<64 hex>`) is the HMAC-SHA256 of `body` under `secret`. Web Crypto's
 * `verify` compares in constant time.
 */
export async function checkSignature(
  secret: string,
  body: ArrayBuffer,
  header: string | null,
): Promise<SignatureCheck> {
  if (!header) return "missing"

  const match = /^sha256=([0-9a-f]{64})$/i.exec(header)

  if (!match?.[1]) return "invalid"

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  )

  const valid = await crypto.subtle.verify("HMAC", key, hexBytes(match[1]), body)

  return valid ? "valid" : "invalid"
}
