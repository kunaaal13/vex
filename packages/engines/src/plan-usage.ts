import type { PlanLine, PlanWindow } from "@kriyabot/protocol/plan-usage"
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

/** Dollars, as the vendors' sites show them. */
const usd = (amount: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(amount)

/** Codex credits are sold 1,000 for $40, so a balance's dollar figure is an estimate at that. */
const CODEX_CREDIT_USD = 0.04

/** Legacy per-model weekly keys, read only for models `limits[]` does not cover. */
const CLAUDE_LEGACY_MODEL_WEEKS = [
  ["Fable", "seven_day_fable"],
  ["Sonnet", "seven_day_sonnet"],
  ["Opus", "seven_day_opus"],
] as const

/** A plan's windows and its other facts. */
export interface PlanDetail {
  windows: PlanWindow[]
  lines: PlanLine[]
}

/**
 * `GET api.anthropic.com/api/oauth/usage` → the 5-hour session, the week, each model's own week
 * (`limits[]` rows of kind `weekly_scoped`, named by the model; older `seven_day_<model>` keys as a
 * fallback), and extra usage spend.
 */
export function parseClaudeUsage(body: unknown, now: number): PlanDetail {
  const windows: PlanWindow[] = []
  const lines: PlanLine[] = []

  const push = (label: string, used: unknown, resets: unknown) => {
    const usedPercent = percent(used)

    if (usedPercent !== null) windows.push({ label, usedPercent, resetsAt: resetTime(resets, now) })
  }

  const pushWindow = (label: string, window: unknown) =>
    push(label, field(window, "utilization"), field(window, "resets_at"))

  pushWindow("5h", field(body, "five_hour"))
  pushWindow("Weekly", field(body, "seven_day"))

  const models = new Set<string>()
  const limits = field(body, "limits")

  for (const entry of isArray(limits) ? limits : []) {
    if (field(entry, "kind") !== "weekly_scoped") continue

    const model = text(field(field(field(entry, "scope"), "model"), "display_name"))?.trim()

    if (!model || models.has(model)) continue

    models.add(model)
    push(model, field(entry, "percent"), field(entry, "resets_at"))
  }

  for (const [label, key] of CLAUDE_LEGACY_MODEL_WEEKS) {
    if (!models.has(label)) pushWindow(label, field(body, key))
  }

  const extra = field(body, "extra_usage")
  const used = number(field(extra, "used_credits"))

  if (isObject(extra) && field(extra, "is_enabled") !== false && used !== null) {
    const limit = number(field(extra, "monthly_limit"))
    const spent = usd(used / 100)

    lines.push({
      label: "Extra usage",
      value: limit && limit > 0 ? `${spent} of ${usd(limit / 100)}` : `${spent} spent`,
    })
  }

  return { windows, lines }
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
 * `GET chatgpt.com/backend-api/wham/usage` → the primary and secondary windows (named by their
 * length: a plan's primary window can be the week), the credit balance, and the plan.
 */
export function parseCodexUsage(body: unknown, now: number): PlanDetail & { plan: string | null } {
  const limits = field(body, "rate_limit")
  const windows: PlanWindow[] = []
  const lines: PlanLine[] = []

  for (const [fallback, key] of [
    ["5h", "primary_window"],
    ["Weekly", "secondary_window"],
  ] as const) {
    const window = field(limits, key)
    const usedPercent = percent(field(window, "used_percent"))

    if (usedPercent === null) continue

    windows.push({
      label: windowLabel(number(field(window, "limit_window_seconds"))) ?? fallback,
      usedPercent,
      resetsAt: resetTime(field(window, "reset_at"), now, field(window, "reset_after_seconds")),
    })
  }

  const credits = field(body, "credits")
  const balance = number(field(credits, "balance"))

  if (balance !== null && (field(credits, "has_credits") !== false || balance > 0)) {
    const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(balance)

    lines.push({
      label: "Credits",
      value: `${count} left (about ${usd(balance * CODEX_CREDIT_USD)})`,
    })
  }

  return { windows, lines, plan: text(field(body, "plan_type")) }
}
