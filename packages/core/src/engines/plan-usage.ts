import type { PlanLine, PlanWindow } from "@vex/core/engines/plan-usage-schema"
import { isNil, isString } from "@vex/core/utils/guards"
import { z } from "zod"

/** A plan sign-in's access token, as the usage endpoints take it. */
export interface PlanToken {
  accessToken: string
  /** Epoch ms; past it the vendor refuses the token until the CLI renews it. */
  expiresAt: number | null
  plan: string | null
  /** Codex: the ChatGPT account the token is for (`ChatGPT-Account-Id`). */
  accountId: string | null
}

/** A field that reads as null when missing or of another type, so one odd field never sinks the rest. */
const loose = <T extends z.ZodType>(schema: T) => schema.nullish().catch(null)

/** Non-empty text, or null. */
const text = (value: string | null | undefined): string | null => value || null

/** An ISO timestamp or epoch seconds. */
const ResetAt = z.union([z.string(), z.number()])

const ClaudeCredentials = z.object({
  claudeAiOauth: loose(
    z.object({
      accessToken: loose(z.string()),
      expiresAt: loose(z.number()),
      subscriptionType: loose(z.string()),
    }),
  ),
})

const CodexAuth = z.object({
  tokens: loose(z.object({ access_token: loose(z.string()), account_id: loose(z.string()) })),
})

const ClaudeWindow = loose(z.object({ utilization: loose(z.number()), resets_at: loose(ResetAt) }))

const ClaudeLimit = loose(
  z.object({
    kind: loose(z.string()),
    percent: loose(z.number()),
    resets_at: loose(ResetAt),
    scope: loose(z.object({ model: loose(z.object({ display_name: loose(z.string()) })) })),
  }),
)

const ClaudeUsage = z.object({
  five_hour: ClaudeWindow,
  seven_day: ClaudeWindow,
  seven_day_fable: ClaudeWindow,
  seven_day_sonnet: ClaudeWindow,
  seven_day_opus: ClaudeWindow,
  limits: loose(z.array(ClaudeLimit)),
  extra_usage: loose(
    z.object({
      is_enabled: loose(z.boolean()),
      used_credits: loose(z.number()),
      monthly_limit: loose(z.number()),
    }),
  ),
})

const CodexWindow = loose(
  z.object({
    used_percent: loose(z.number()),
    limit_window_seconds: loose(z.number()),
    reset_at: loose(ResetAt),
    reset_after_seconds: loose(z.number()),
  }),
)

const CodexUsage = z.object({
  plan_type: loose(z.string()),
  rate_limit: loose(z.object({ primary_window: CodexWindow, secondary_window: CodexWindow })),
  credits: loose(z.object({ has_credits: loose(z.boolean()), balance: loose(z.number()) })),
})

/** Parses JSON text against a schema, or null. */
function parseJson<T extends z.ZodType>(raw: string, schema: T): z.output<T> | null {
  try {
    return schema.safeParse(JSON.parse(raw)).data ?? null
  } catch {
    return null
  }
}

/** Claude Code's `.credentials.json` (`claudeAiOauth`) → its token, or null. */
export function claudePlanToken(credentials: string): PlanToken | null {
  const oauth = parseJson(credentials, ClaudeCredentials)?.claudeAiOauth
  const accessToken = text(oauth?.accessToken)

  if (!accessToken) return null

  return {
    accessToken,
    expiresAt: oauth?.expiresAt ?? null,
    plan: text(oauth?.subscriptionType),
    accountId: null,
  }
}

/** Codex's `auth.json` (`tokens`) → its token, or null (an API-key-only file has none). */
export function codexPlanToken(auth: string): PlanToken | null {
  const tokens = parseJson(auth, CodexAuth)?.tokens
  const accessToken = text(tokens?.access_token)

  if (!accessToken) return null

  return { accessToken, expiresAt: null, plan: null, accountId: text(tokens?.account_id) }
}

/** 0–100, or null when not a number. */
function percent(value: number | null | undefined): number | null {
  return isNil(value) ? null : Math.min(100, Math.max(0, value))
}

/** An ISO timestamp or epoch seconds → epoch ms, or null. */
function resetTime(
  value: z.output<typeof ResetAt> | null | undefined,
  now: number,
  afterSeconds?: number | null,
): number | null {
  if (isString(value)) {
    const at = Date.parse(value)

    if (!Number.isNaN(at)) return at
  } else if (!isNil(value)) {
    return value * 1000
  }

  return isNil(afterSeconds) ? null : now + afterSeconds * 1000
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
  const usage = ClaudeUsage.safeParse(body).data
  const windows: PlanWindow[] = []
  const lines: PlanLine[] = []

  const push = (
    label: string,
    used: number | null | undefined,
    resets: z.output<typeof ResetAt> | null | undefined,
  ) => {
    const usedPercent = percent(used)

    if (usedPercent !== null) windows.push({ label, usedPercent, resetsAt: resetTime(resets, now) })
  }

  const pushWindow = (label: string, window: z.output<typeof ClaudeWindow> | undefined) =>
    push(label, window?.utilization, window?.resets_at)

  pushWindow("5h", usage?.five_hour)
  pushWindow("Weekly", usage?.seven_day)

  const models = new Set<string>()

  for (const entry of usage?.limits ?? []) {
    if (entry?.kind !== "weekly_scoped") continue

    const model = text(entry.scope?.model?.display_name)?.trim()

    if (!model || models.has(model)) continue

    models.add(model)
    push(model, entry.percent, entry.resets_at)
  }

  for (const [label, key] of CLAUDE_LEGACY_MODEL_WEEKS) {
    if (!models.has(label)) pushWindow(label, usage?.[key])
  }

  const extra = usage?.extra_usage
  const used = extra?.used_credits

  if (extra && extra.is_enabled !== false && !isNil(used)) {
    const limit = extra.monthly_limit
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
  const usage = CodexUsage.safeParse(body).data
  const windows: PlanWindow[] = []
  const lines: PlanLine[] = []

  for (const [fallback, key] of [
    ["5h", "primary_window"],
    ["Weekly", "secondary_window"],
  ] as const) {
    const window = usage?.rate_limit?.[key]
    const usedPercent = percent(window?.used_percent)

    if (usedPercent === null) continue

    windows.push({
      label: windowLabel(window?.limit_window_seconds ?? null) ?? fallback,
      usedPercent,
      resetsAt: resetTime(window?.reset_at, now, window?.reset_after_seconds),
    })
  }

  const credits = usage?.credits
  const balance = credits?.balance

  if (!isNil(balance) && (credits?.has_credits !== false || balance > 0)) {
    const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(balance)

    lines.push({
      label: "Credits",
      value: `${count} left (about ${usd(balance * CODEX_CREDIT_USD)})`,
    })
  }

  return { windows, lines, plan: text(usage?.plan_type) }
}
