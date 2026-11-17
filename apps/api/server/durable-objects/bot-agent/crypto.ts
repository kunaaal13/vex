import { sha256Text } from "@vex/core/utils/hash"

/** A URL-safe random secret (32 bytes). */
export function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))

  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** A random word that frames a webhook body, so the body cannot fake the end of its own frame. */
export function randomFence(): string {
  return [...crypto.getRandomValues(new Uint8Array(6))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

/** Whether `secret` hashes to `expected`, compared in constant time. */
export async function secretMatches(secret: string, expected: string): Promise<boolean> {
  const actual = new TextEncoder().encode(await sha256Text(secret))
  const wanted = new TextEncoder().encode(expected)

  if (actual.length !== wanted.length) return false

  let difference = 0

  for (const [index, byte] of actual.entries()) difference |= byte ^ (wanted[index] ?? 0)

  return difference === 0
}
