import type { JsonValue } from "@vex/core/protocol/json"
import { isObject } from "@vex/core/shared/guards"

/** How many identical calls one turn may make before the guard blocks the next. */
export const REPEAT_LIMIT = 5

/** A `JSON.stringify` replacer that writes each object's keys in sorted order, at every depth. */
function sortedKeys(_key: string, value: unknown) {
  if (!isObject(value)) return value

  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((key) => [key, value[key]]),
  )
}

/** The identity of a call: tool name plus arguments with keys sorted, so key order never matters. */
export function callFingerprint(name: string, input: JsonValue): string {
  return `${name}:${JSON.stringify(input, sortedKeys)}`
}

/** True once `fingerprint` already appears `limit` times among this turn's calls. Pure. */
export function isRunaway(
  earlier: readonly string[],
  fingerprint: string,
  limit: number = REPEAT_LIMIT,
): boolean {
  return earlier.filter((entry) => entry === fingerprint).length >= limit
}

/** The longest repeating run of different calls the guard looks for (A→B→A→B…, A→B→C→A→B→C…). */
export const CYCLE_MAX_PERIOD = 4

/** How many times a run of calls may repeat back to back before the guard blocks it. */
export const CYCLE_REPEATS = 3

/**
 * True when `fingerprint` would complete the same run of 2 to `CYCLE_MAX_PERIOD` calls repeated
 * `CYCLE_REPEATS` times in a row (a bot clicking between two pages forever). Pure.
 */
export function isCycling(earlier: readonly string[], fingerprint: string): boolean {
  const calls = [...earlier, fingerprint]

  for (let period = 2; period <= CYCLE_MAX_PERIOD; period++) {
    const span = period * CYCLE_REPEATS

    if (calls.length < span) continue

    const tail = calls.slice(-span)
    const block = tail.slice(0, period)

    if (new Set(block).size > 1 && tail.every((call, index) => call === block[index % period])) {
      return true
    }
  }

  return false
}
