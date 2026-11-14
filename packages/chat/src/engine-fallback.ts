import type {
  EngineChoice,
  EngineFailure,
  EngineFailureReason,
  EngineSwitchReason,
} from "@kriyabot/protocol/engine-status"
import type { EngineSwitchEvent, EventRecord } from "@kriyabot/protocol/event-log"
import type { PlanWindow } from "@kriyabot/protocol/plan-usage"

import type { UserErrorKind } from "./user-errors"

/**
 * Engine and model fallback for one turn: which failures move a turn to the bot's next engine,
 * which engine that is (skipping ones that failed lately or whose plan window is used up), how
 * long a failure keeps an engine out, and the divider the chat shows. Pure.
 */

/** How long a failed engine is skipped, at least. */
export const FALLBACK_COOLDOWN_MS = 30 * 60_000

/** What the hub knows about one engine as a turn starts. */
export interface EngineReadiness {
  engineId: string
  /** Signed in or keyed (a CLI on the user's own runner counts as ready: its login is there). */
  ready: boolean
  /** The plan's windows, when a subscription CLI reports them. */
  windows: readonly PlanWindow[]
}

/** One engine the turn passed over, and why. */
export interface PassedEngine {
  choice: EngineChoice
  reason: EngineSwitchReason
}

/** The engine a turn runs on next, with the ones it passed over on the way. */
export interface NextEngine {
  choice: EngineChoice
  passed: PassedEngine[]
}

/** What `nextEngine` decides from. */
export interface NextEngineInput {
  /** The main engine first, then the fallbacks (`engineCandidates`). */
  candidates: readonly EngineChoice[]
  /** Engines this turn already ran on. */
  tried: readonly EngineChoice[]
  failures: readonly EngineFailure[]
  readiness: readonly EngineReadiness[]
  now: number
}

/** Missing credits or a spent balance, as providers word it. */
const NO_CREDITS =
  /credit balance is too low|insufficient[_ ](credits|funds|balance|quota)|out of credits|no credits|payment required|\b402\b|billing/i

const sameChoice = (a: EngineChoice, b: EngineChoice) =>
  a.engineId === b.engineId && a.model === b.model

/** The main engine, then each fallback once, in order. */
export function engineCandidates(
  main: EngineChoice,
  fallbacks: readonly EngineChoice[],
): EngineChoice[] {
  const out: EngineChoice[] = [main]

  for (const choice of fallbacks) {
    if (!out.some((seen) => sameChoice(seen, choice))) out.push(choice)
  }

  return out
}

/**
 * Whether a failure moves the turn to a fallback, and as what: a usage `limit` (`limited`, from
 * `usageLimitIn`), missing `credits`, a refused sign-in or key, or the provider being busy or
 * unreachable. Anything else (a too-long chat, an unknown error) stays on the engine.
 */
export function fallbackReason(
  raw: string,
  kind: UserErrorKind,
  limited: boolean,
): EngineFailureReason | null {
  if (NO_CREDITS.test(raw)) return "credits"

  if (limited) return "limit"

  if (kind === "signin" || kind === "key") return "signin"

  if (kind === "rate" || kind === "network") return "provider"

  return null
}

/**
 * When a failure stops keeping its engine out: `FALLBACK_COOLDOWN_MS` after it, or when a limit
 * the engine named resets, whichever is later.
 */
export function cooldownUntil(at: number, resetsAt: number | null): number {
  return Math.max(at + FALLBACK_COOLDOWN_MS, resetsAt ?? 0)
}

/** The failure still keeping this engine (or, for provider errors, this model) out, if any. */
export function coolingFailure(
  failures: readonly EngineFailure[],
  choice: EngineChoice,
  now: number,
): EngineFailure | undefined {
  return failures.find(
    (failure) =>
      failure.until > now &&
      failure.engineId === choice.engineId &&
      (failure.reason !== "provider" || failure.model === choice.model),
  )
}

/** A window that covers the whole plan: the 5-hour session, the week, or one named by its length. */
const PLAN_WIDE = /^(5h|weekly|\d+[hd])$/i

/**
 * Whether a plan has no room left for `model`: a window that applies to it (plan-wide, or a
 * model's own week such as `Opus`) is fully used and has not reset yet.
 */
export function windowExhausted(
  windows: readonly PlanWindow[],
  model: string,
  now: number,
): boolean {
  const name = model.toLowerCase()

  return windows.some(
    (window) =>
      window.usedPercent >= 100 &&
      (window.resetsAt === null || window.resetsAt > now) &&
      (PLAN_WIDE.test(window.label) || name.includes(window.label.toLowerCase())),
  )
}

/** Why an engine cannot take the turn now, or null when it can. */
function skipReason(choice: EngineChoice, input: NextEngineInput): EngineSwitchReason | null {
  const readiness = input.readiness.find((entry) => entry.engineId === choice.engineId)

  if (readiness && !readiness.ready) return "signin"

  const failure = coolingFailure(input.failures, choice, input.now)

  if (failure) return failure.reason

  if (readiness && windowExhausted(readiness.windows, choice.model, input.now)) return "window"

  return null
}

/**
 * The engine to run the turn on next: the first candidate not yet tried that is ready, not
 * cooling down and has plan room. On the turn's first pick, when every candidate is out, the main
 * engine runs anyway (its own failure then tells the user what to do). Null: nothing left to try.
 */
export function nextEngine(input: NextEngineInput): NextEngine | null {
  const passed: PassedEngine[] = []

  for (const choice of input.candidates) {
    if (input.tried.some((tried) => sameChoice(tried, choice))) continue

    const reason = skipReason(choice, input)

    if (reason === null) return { choice, passed }

    passed.push({ choice, reason })
  }

  const [main] = input.candidates

  return input.tried.length === 0 && main ? { choice: main, passed: [] } : null
}

/** Why the turn left an engine, as the divider says it. */
const WHY: Readonly<Record<EngineSwitchReason, (label: string) => string>> = {
  limit: (label) => `${label} hit its limit`,
  credits: (label) => `${label} is out of credits`,
  signin: (label) => `${label} needs a new sign-in or key`,
  provider: (label) => `${label} is not responding`,
  window: (label) => `${label}'s plan window is used up`,
}

/**
 * The divider's words: "Switched to Codex · Claude Code hit its limit". A move to another model of
 * the same engine names the model.
 */
export function switchNote(event: Pick<EngineSwitchEvent, "from" | "to" | "reason">): string {
  const to = event.to.engineId === event.from.engineId ? event.to.model : event.to.label

  return `Switched to ${to} · ${WHY[event.reason](event.from.label)}`
}

/** A switch as the chat shows it: where it sits, and its words. */
export interface EngineSwitchView {
  seq: number
  turnId: number
  note: string
}

/** Folds `engine_switch` events into the chat's dividers. */
export function reduceEngineSwitches(
  switches: readonly EngineSwitchView[],
  record: EventRecord,
): readonly EngineSwitchView[] {
  if (record.event.type !== "engine_switch") return switches

  return [...switches, { seq: record.seq, turnId: record.turnId, note: switchNote(record.event) }]
}
