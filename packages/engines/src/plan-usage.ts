import type { PlanWindow } from "@kriyabot/protocol/plan-usage"
import { hasKey, isArray, isNumber, isObject, isString } from "@kriyabot/shared/guards"

/** A plan sign-in's access token, as the usage endpoints take it. */
export interface PlanToken {
  accessToken: string
  /** Epoch ms; past it the vendor refuses the token until the CLI renews it. */
  expiresAt: number | null
  plan: string | null
  /** Codex: the ChatGPT account the token is for (`ChatGPT-Account-Id`). */
  accountId: string | null
}

const field = (value: unknown, key: string): unknown => (hasKey(value, key) ? value[key] : null)
const text = (value: unknown): string | null => (isString(value) && value ? value : null)
const number = (value: unknown): number | null => (isNumber(value) ? value : null)

/** Parses JSON, or null. */
function json(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** Claude Code's `.credentials.json` (`claudeAiOauth`) → its token, or null. */
export function claudePlanToken(credentials: string): PlanToken | null {
  const oauth = field(json(credentials), "claudeAiOauth")
  const accessToken = text(field(oauth, "accessToken"))

  if (!accessToken) return null

  return {
    accessToken,
    expiresAt: number(field(oauth, "expiresAt")),
    plan: text(field(oauth, "subscriptionType")),
    accountId: null,
  }
}

/** Codex's `auth.json` (`tokens`) → its token, or null (an API-key-only file has none). */
export function codexPlanToken(auth: string): PlanToken | null {
  const tokens = field(json(auth), "tokens")
  const accessToken = text(field(tokens, "access_token"))

  if (!accessToken) return null

  return { accessToken, expiresAt: null, plan: null, accountId: text(field(tokens, "account_id")) }
}

/** 0–100, or null when not a number. */
function percent(value: unknown): number | null {
  const n = number(value)

  return n === null ? null : Math.min(100, Math.max(0, n))
}

/** An ISO timestamp or epoch seconds → epoch ms, or null. */
function resetTime(value: unknown, now: number, afterSeconds?: unknown): number | null {
  if (isString(value)) {
    const at = Date.parse(value)

    if (!Number.isNaN(at)) return at
  }

  const seconds = number(value)

  if (seconds !== null) return seconds * 1000

  const after = number(afterSeconds)

  return after === null ? null : now + after * 1000
}

/**
 * `GET api.anthropic.com/api/oauth/usage` → windows: the 5-hour session, the week, and each
 * model's own weekly window (`limits[]` rows scoped to a model).
 */
export function parseClaudeUsage(body: unknown, now: number): PlanWindow[] {
  const windows: PlanWindow[] = []

  const push = (label: string, used: unknown, resets: unknown) => {
    const usedPercent = percent(used)

    if (usedPercent !== null) windows.push({ label, usedPercent, resetsAt: resetTime(resets, now) })
  }

  for (const [label, key] of [
    ["5h", "five_hour"],
    ["Weekly", "seven_day"],
  ] as const) {
    const window = field(body, key)

    push(label, field(window, "utilization"), field(window, "resets_at"))
  }

  const limits = field(body, "limits")

  for (const entry of isArray(limits) ? limits : []) {
    if (!isObject(entry)) continue

    const model = text(field(entry, "model")) ?? text(field(entry, "name"))
    const scoped = text(field(entry, "type"))?.includes("scoped") ?? false

    if (model && scoped) {
      push(model, field(entry, "percent") ?? field(entry, "utilization"), field(entry, "resets_at"))
    }
  }

  return windows
}

/** A window's name from its length: `5h`, `Weekly`, else whole hours or days; null if unknown. */
function windowLabel(seconds: number | null): string | null {
  if (seconds === null || seconds <= 0) return null

  const hours = Math.round(seconds / 3600)

  if (hours === 5) return "5h"

  if (hours === 168) return "Weekly"

  return hours % 24 === 0 ? `${hours / 24}d` : `${hours}h`
}

/**
 * `GET chatgpt.com/backend-api/wham/usage` → windows: the 5-hour (primary) and weekly
 * (secondary) limits, and the plan.
 */
export function parseCodexUsage(
  body: unknown,
  now: number,
): { windows: PlanWindow[]; plan: string | null } {
  const limits = field(body, "rate_limit")
  const windows: PlanWindow[] = []

  for (const [fallback, key] of [
    ["5h", "primary_window"],
    ["Weekly", "secondary_window"],
  ] as const) {
    const window = field(limits, key)
    const usedPercent = percent(field(window, "used_percent"))

    if (usedPercent === null) continue

    // Named by its length, not its slot: some plans' primary window is the week.
    windows.push({
      label: windowLabel(number(field(window, "limit_window_seconds"))) ?? fallback,
      usedPercent,
      resetsAt: resetTime(field(window, "reset_at"), now, field(window, "reset_after_seconds")),
    })
  }

  return { windows, plan: text(field(body, "plan_type")) }
}
