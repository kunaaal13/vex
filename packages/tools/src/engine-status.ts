import type { EngineChoice, EngineStatus } from "@kriyabot/protocol/engine-status"
import type { PlanWindow } from "@kriyabot/protocol/plan-usage"
import type { ToolDef } from "@kriyabot/protocol/tool-catalog"

/** The rule key of `engine_status` ("engines" in a bot's tool rules); a read, so allowed. */
export const ENGINES_ACTION_CLASS = "engines"

/**
 * Lists the user's engines with whether each is signed in, the room left in its plan windows and
 * any recent failure, so a bot (Karta above all) can pick an engine with room. Runs in the
 * BotAgent on the hub's `engineStatus`.
 */
export const ENGINE_STATUS: ToolDef = {
  name: "engine_status",
  description:
    "List the user's engines (Claude Code, Codex, Workers AI, API keys): whether each is signed in or has a key, how much of each plan's 5-hour and weekly window is left and when it resets, and any engine that failed lately and is being skipped. Use it before choosing an engine for a bot or a heavy task, to pick one with room left. Plan figures can be up to ten minutes old.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  effect: "read",
  actionClass: ENGINES_ACTION_CLASS,
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/** "2h 10m", "45m", "3d 4h": how long until `at`. */
function until(at: number, now: number): string {
  const minutes = Math.max(1, Math.round((at - now) / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60

  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`

  if (hours > 0) return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`

  return `${rest}m`
}

/** "5h: 18% left, resets in 2h 10m". */
function windowLine(window: PlanWindow, now: number): string {
  const left = `${Math.round(100 - window.usedPercent)}% left`

  return window.resetsAt !== null && window.resetsAt > now
    ? `${window.label}: ${left}, resets in ${until(window.resetsAt, now)}`
    : `${window.label}: ${left}`
}

/** Words for a failure's reason. */
const FAILED: Readonly<Record<EngineStatus["failures"][number]["reason"], string>> = {
  limit: "hit a usage limit",
  credits: "ran out of credits",
  signin: "had its sign-in or key refused",
  provider: "failed at the provider",
}

/** What the plan reading says beyond its windows, by its status. */
const PLAN_STATUS: Readonly<Record<NonNullable<EngineStatus["plan"]>["status"], string>> = {
  ok: "",
  "signed-out": "",
  stale: "plan usage unknown until its next cloud turn renews the sign-in",
  error: "plan usage could not be read",
}

/** One engine's line: name, sign-in, plan and windows, and what it is cooling down from. */
function engineLine(status: EngineStatus, now: number): string {
  const parts: string[] = []

  if (!status.signedIn) {
    parts.push(status.kind === "cli" ? "not signed in in Kriya" : "no API key")
  } else if (status.engineId === "workers-ai") {
    parts.push("ready, no key needed")
  } else {
    parts.push(status.kind === "cli" ? "signed in" : "API key saved")
  }

  const plan = status.plan

  if (plan?.plan) parts.push(`${plan.plan} plan`)

  if (plan && PLAN_STATUS[plan.status]) parts.push(PLAN_STATUS[plan.status])

  for (const window of plan?.windows ?? []) parts.push(windowLine(window, now))

  for (const failure of status.failures) {
    const model = failure.reason === "provider" ? ` (${failure.model})` : ""

    parts.push(`${FAILED[failure.reason]}${model}; skipped for ${until(failure.until, now)}`)
  }

  return `- ${status.label} (${status.engineId}): ${parts.join("; ")}`
}

/** A choice as the bot reads it: "Codex (default)". */
function choiceText(choice: EngineChoice, statuses: readonly EngineStatus[]): string {
  const label = statuses.find((status) => status.engineId === choice.engineId)?.label

  return `${label ?? choice.engineId} (${choice.model})`
}

/**
 * What `engine_status` returns: every engine on one line, then which this bot runs on and its
 * fallbacks. Pure.
 */
export function engineStatusText(
  statuses: readonly EngineStatus[],
  bot: { main: EngineChoice; fallbacks: readonly EngineChoice[] },
  now: number,
): string {
  const fallbacks = bot.fallbacks.map((choice) => choiceText(choice, statuses))

  return [
    "The user's engines:",
    ...statuses.map((status) => engineLine(status, now)),
    "",
    `You run on ${choiceText(bot.main, statuses)}.`,
    fallbacks.length > 0
      ? `When it fails with a limit, missing credits, a sign-in or a provider error, the turn moves to: ${fallbacks.join(", then ")}.`
      : "You have no fallback engines.",
  ].join("\n")
}
