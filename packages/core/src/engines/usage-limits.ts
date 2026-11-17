import { isUndefined } from "@vex/core/shared/guards"

/**
 * Plan and rate limits, read from what an engine said when it stopped. Pure.
 *
 * Codex (ChatGPT plan) fails the prompt with "You've hit your usage limit … try again in 2 hours";
 * Claude Code answers "Claude AI usage limit reached|<unix seconds>"; API providers answer 429 /
 * "rate limit" / "quota". When no reset time is given, the bot retries after `DEFAULT_WAIT_MS`.
 */

/** How long to wait when the engine names no reset time. */
export const DEFAULT_WAIT_MS = 60 * 60_000

const LIMIT_TEXT =
  /usage limit|rate limit|rate_limit|quota|too many requests|\b429\b|limit reached|usage_limit_reached/i

const UNIT_MS: ReadonlyMap<string, number> = new Map(
  Object.entries({
    s: 1000,
    sec: 1000,
    second: 1000,
    m: 60_000,
    min: 60_000,
    minute: 60_000,
    h: 3_600_000,
    hr: 3_600_000,
    hour: 3_600_000,
    d: 86_400_000,
    day: 86_400_000,
  } satisfies Record<string, number>),
)

/** "in 2 hours 15 minutes", "in 3h 20m", "in 45 seconds": the total, or null. */
function durationAfterIn(text: string): number | null {
  const tail = /\bin\s+((?:\d+(?:\.\d+)?\s*[a-z]+[\s,and]*)+)/i.exec(text)?.[1]

  if (isUndefined(tail)) return null

  let total = 0

  for (const [, amount, unit] of tail.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi)) {
    const name = (unit ?? "").toLowerCase()
    const ms = UNIT_MS.get(name) ?? UNIT_MS.get(name.replace(/s$/, ""))

    if (!isUndefined(ms)) total += Number(amount) * ms
  }

  return total > 0 ? total : null
}

/** When the limit lifts, in epoch ms, from Claude's `|<unix seconds>`, a "resets_in" or "in 2h". */
function resetTime(text: string, now: number): number | null {
  const claudeEpoch = /usage limit reached\|(\d{9,11})/i.exec(text)?.[1]

  if (!isUndefined(claudeEpoch)) return Number(claudeEpoch) * 1000

  const seconds = /resets?_in_seconds["':\s]+(\d+)/i.exec(text)?.[1]

  if (!isUndefined(seconds)) return now + Number(seconds) * 1000

  const resetsAt = /resets?_at["':\s]+(\d{9,13})/i.exec(text)?.[1]

  if (!isUndefined(resetsAt)) {
    const value = Number(resetsAt)

    return value < 1e12 ? value * 1000 : value
  }

  const wait = durationAfterIn(text)

  return wait === null ? null : now + wait
}

/** A limit the engine reported: when it lifts (estimated when unsaid). Null when it is no limit. */
export function usageLimitIn(
  text: string,
  now: number,
): { resetsAt: number; estimated: boolean } | null {
  if (!LIMIT_TEXT.test(text)) return null

  const resetsAt = resetTime(text, now)

  return resetsAt !== null && resetsAt > now
    ? { resetsAt, estimated: false }
    : { resetsAt: now + DEFAULT_WAIT_MS, estimated: true }
}
