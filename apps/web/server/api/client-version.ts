/** `X-Kriyabot-Client` as the desktop app sends it: `desktop/<semver>`. */
const CLIENT_HEADER = /^desktop\/(\d+)\.(\d+)\.(\d+)/

/**
 * Whether the `X-Kriyabot-Client` header names a desktop app older than `minimum` (`x.y.z`).
 * Other clients, and a missing header, are never too old.
 */
export function isOutdatedClient(header: string | undefined, minimum: string): boolean {
  const match = CLIENT_HEADER.exec(header ?? "")

  if (!match) return false

  const have = match.slice(1, 4).map(Number)
  const need = minimum.split(".").map(Number)

  for (let index = 0; index < 3; index += 1) {
    const left = have[index] ?? 0
    const right = need[index] ?? 0

    if (left !== right) return left < right
  }

  return false
}
