const encoder = new TextEncoder()

/** Domain label so this key can never be confused with another HKDF use of the same master key. */
const INFO = encoder.encode("kriyabot/user-key/v1")

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.trim())

  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index++) bytes[index] = binary.codePointAt(index) ?? 0

  return bytes
}

/**
 * The AES-GCM key that seals one user's secrets: `HKDF-SHA256(MASTER_KEY, salt = userId)`.
 * `masterKey` is the base64 `MASTER_KEY` Worker secret (32 random bytes). Not extractable.
 */
export async function deriveUserKey(masterKey: string, userId: string): Promise<CryptoKey> {
  const raw = decodeBase64(masterKey)

  if (raw.length < 32) throw new Error("MASTER_KEY must be at least 32 bytes of base64")

  const base = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"])

  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode(userId), info: INFO },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  )
}
