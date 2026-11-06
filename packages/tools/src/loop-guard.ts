import { isArray, isObject } from "@kriyabot/shared/guards"

/** How many identical calls one turn may make before the guard blocks the next. */
export const REPEAT_LIMIT = 5

function stable(value: unknown): unknown {
  if (isArray(value)) return value.map(stable)

  if (!isObject(value)) return value

  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((key) => [key, stable(value[key])]),
  )
}

/** The identity of a call: tool name plus arguments with keys sorted, so key order never matters. */
export function callFingerprint(name: string, input: unknown): string {
  return `${name}:${JSON.stringify(stable(input))}`
}

/** True once `fingerprint` already appears `limit` times among this turn's calls. Pure. */
export function isRunaway(
  earlier: readonly string[],
  fingerprint: string,
  limit: number = REPEAT_LIMIT,
): boolean {
  return earlier.filter((entry) => entry === fingerprint).length >= limit
}
