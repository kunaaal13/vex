/** The HMAC-SHA256 encoding the Worker's minted tokens share. Effectful. */

const encoder = new TextEncoder()

/** Bytes as base64url without padding: safe inside a dot-separated token. */
export function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")
}

/** base64url text back to bytes; throws on text that is not base64url. */
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"))
  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index++) bytes[index] = binary.codePointAt(index) ?? 0

  return bytes
}

/** An HMAC-SHA256 key from a text secret, for the given uses. */
export function hmacKey(
  secret: string,
  usages: ("sign" | "verify")[] = ["sign", "verify"],
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages,
  )
}

/** base64url HMAC-SHA256 of `text` keyed by `secret`. */
export async function hmacSignature(secret: string, text: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(text))

  return toBase64Url(new Uint8Array(signature))
}

/** Whether `signature` is that HMAC of `text`; text that is not base64url simply does not match. */
export async function hmacMatches(
  secret: string,
  text: string,
  signature: string,
): Promise<boolean> {
  try {
    return await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromBase64Url(signature),
      encoder.encode(text),
    )
  } catch {
    return false
  }
}
