const encoder = new TextEncoder()

const decoder = new TextDecoder()

/** A sealed value as stored: AES-GCM ciphertext (tag included) and its 12-byte nonce. */
export interface Sealed {
  ciphertext: ArrayBuffer
  iv: ArrayBuffer
}

/**
 * Encrypts `plaintext` with a fresh random nonce. `context` (for example `api_keys:anthropic`)
 * is bound as associated data, so a sealed value only opens in the row it was written to.
 */
export async function seal(key: CryptoKey, plaintext: string, context: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12))

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(context) },
    key,
    encoder.encode(plaintext),
  )

  return { ciphertext, iv: iv.buffer }
}

/** Decrypts a value from `seal`. Throws if the key, context or bytes do not match. */
export async function open(key: CryptoKey, sealed: Sealed, context: string): Promise<string> {
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: sealed.iv, additionalData: encoder.encode(context) },
    key,
    sealed.ciphertext,
  )

  return decoder.decode(plaintext)
}

/**
 * Opens with the first key that works, newest first, and says which one did: index 0 means the
 * current key; anything later means the value should be sealed again with the current key.
 */
export async function openWithAny(
  keys: readonly CryptoKey[],
  sealed: Sealed,
  context: string,
): Promise<{ plaintext: string; keyIndex: number }> {
  for (const [keyIndex, key] of keys.entries()) {
    try {
      return { plaintext: await open(key, sealed, context), keyIndex }
    } catch {
      // Not sealed with this key; try the next.
    }
  }

  throw new Error(`Cannot open ${context}: sealed with an unknown MASTER_KEY`)
}
