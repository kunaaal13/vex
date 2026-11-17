import { isString, isUndefined } from "@vex/core/shared/guards"

/**
 * Hiding known secret values (API keys, CLI logins, bot secrets, turn tokens) in text before it is
 * logged or sent anywhere. Each value is matched in the forms output tends to echo it in, and a
 * stream holds back a tail that could be the start of one, so a value split across two chunks is
 * still caught. Pure.
 */

/** What a hidden value becomes. */
export const REDACTED = "[redacted]"

/**
 * Values shorter than this are never matched: they would hide ordinary words. Eight is the
 * minimum accepted bot secret length.
 */
export const MIN_SECRET_LENGTH = 8

/** Base64 of a string's UTF-8 bytes. */
function base64(value: string): string {
  let binary = ""

  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte)

  return btoa(binary)
}

/**
 * Every form of `value` worth hiding: raw, JSON-escaped, URL-encoded and base64 (standard,
 * URL-safe, unpadded). Empty for a value too short to match safely.
 */
export function secretVariants(value: string): string[] {
  if (value.length < MIN_SECRET_LENGTH) return []

  const encoded = base64(value)

  const forms = new Set([
    value,
    JSON.stringify(value).slice(1, -1),
    encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(value))),
    new URLSearchParams({ v: value }).toString().slice(2),
    encoded,
    encoded.replaceAll("=", ""),
    encoded.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""),
  ])

  return [...forms].filter((form) => form.length >= MIN_SECRET_LENGTH)
}

/**
 * Login files and other structured credentials: the strings inside a JSON document (tokens, keys),
 * or the whole trimmed text when it is not JSON.
 */
export function credentialValues(text: string): string[] {
  const trimmed = text.trim()
  const values: string[] = []

  try {
    // The reviver sees every value in the document once; only strings are kept.
    JSON.parse(trimmed, (_key, value) => {
      if (isString(value)) values.push(value)

      return value
    })
  } catch {
    return [trimmed]
  }

  return values
}

/**
 * Hides a fixed set of secret values in whole texts (`text`) and in streams of chunks (`stream`,
 * `flush`, per stream key such as "text" or "reasoning"). Values can be added as a turn learns
 * them.
 */
export class SecretRedactor {
  /** Every form of every value, longest first, so a longer form wins over a shorter one inside it. */
  #forms: string[] = []
  /** Per stream: the tail held back because it could be the start of a form. */
  readonly #held = new Map<string, string>()

  constructor(values: readonly string[] = []) {
    this.add(values)
  }

  /** Adds values to hide from now on. */
  add(values: readonly string[]): void {
    const forms = new Set(this.#forms)

    for (const value of values) for (const form of secretVariants(value)) forms.add(form)

    this.#forms = [...forms].toSorted((a, b) => b.length - a.length)
  }

  /** Whether there is anything to hide. */
  get active(): boolean {
    return this.#forms.length > 0
  }

  /** `text` with every form of every value hidden without expanding its length. */
  text(text: string): string {
    let clean = text

    for (const form of this.#forms) {
      if (!clean.includes(form)) continue

      const marker = form.length < REDACTED.length ? "[hidden]" : REDACTED
      const safe = this.#forms.some((secret) => marker.includes(secret)) ? "" : marker

      clean = clean.replaceAll(form, safe)
    }

    // Replacements can join text into another secret, or match one already processed. Removing
    // those matches strictly shortens the text, so the pass always finishes.
    for (;;) {
      const form = this.#forms.find((secret) => clean.includes(secret))

      if (!form) break

      clean = clean.replaceAll(form, "")
    }

    return clean
  }

  /**
   * The next chunk of stream `key`, hidden: what is safe to send now. A tail that could begin a
   * value waits for the next chunk (or `flush`).
   */
  stream(key: string, chunk: string): string {
    const clean = this.text(`${this.#held.get(key) ?? ""}${chunk}`)
    const hold = this.#heldLength(clean)

    this.#held.set(key, clean.slice(clean.length - hold))

    return clean.slice(0, clean.length - hold)
  }

  /** Ends stream `key`: whatever was held back, which turned out not to be a value. */
  flush(key: string): string {
    const held = this.#held.get(key) ?? ""

    this.#held.delete(key)

    return this.text(held)
  }

  /** The length of the longest end of `text` that is the start (not the whole) of some form. */
  #heldLength(text: string): number {
    const last = text.at(-1)

    if (isUndefined(last)) return 0

    let longest = 0

    for (const form of this.#forms) {
      for (let length = Math.min(form.length - 1, text.length); length > longest; length--) {
        if (form[length - 1] === last && text.endsWith(form.slice(0, length))) {
          longest = length
          break
        }
      }
    }

    return longest
  }
}
