import type {
  Commitment,
  CommitmentReport,
  SetCommitmentChecksInput,
} from "@kriyabot/protocol/commitments"
import { cronError, parseCron } from "@kriyabot/routines/cron"
import { isTimezone, nextRunOutsideQuiet } from "@kriyabot/routines/schedule"

/** Failed checks in a row that pause a commitment's checks until the user resumes them. */
export const MAX_CHECK_FAILURES = 3

/** How long a running check may take before it is tried again under the same id. */
export const CHECK_LEASE_MS = 20 * 60_000

/** The reason shown when failures paused checks. */
export const FAILURES_PAUSED =
  "Three checks in a row failed. Look at the last check's chat, then resume checks."

/**
 * Why a bot cannot run checks, or null when it can. A check may only read, and Codex in the cloud
 * sandbox approves its own commands (its read-only mode needs a sandbox the container lacks), so
 * hosted Codex is refused; on a local runner it runs read-only.
 */
export function checkRefusal(
  bot: { engineId: string; runnerId: string | null } | null,
): string | null {
  if (!bot) return "The responsible bot was deleted. Choose another bot."

  if (bot.engineId === "codex" && bot.runnerId === null) {
    return "Codex in the cloud cannot be limited to reading. Run this bot on a local runner, or give checks to a bot on another engine."
  }

  return null
}

/** Throws, with what to fix, for check settings that cannot run. */
export function validateCheckSettings(
  settings: Pick<SetCommitmentChecksInput, "checkPrompt" | "schedule" | "timezone">,
): void {
  if (!isTimezone(settings.timezone)) {
    throw new Error(`${settings.timezone} is not a timezone. Try Asia/Kolkata.`)
  }

  if (settings.schedule && !settings.checkPrompt.trim()) {
    throw new Error("Say what the bot should check before giving checks a schedule.")
  }

  if (settings.schedule?.kind === "minutes") {
    throw new Error("Checks run at most once an hour.")
  }

  if (settings.schedule?.kind === "cron") {
    const unreadable = cronError(settings.schedule.expression)

    if (unreadable) throw new Error(`Custom schedule: ${unreadable}`)

    if (parseCron(settings.schedule.expression).minutes.length > 1) {
      throw new Error("Checks run at most once an hour: give the cron a single minute.")
    }
  }
}

/** When the next scheduled check is due, or null: closed, paused, unscheduled or no instructions. */
export function nextCheckAt(item: Commitment, now: number): number | null {
  if (
    item.status !== "open" ||
    item.checksPaused ||
    item.resolveProposed ||
    !item.schedule ||
    !item.checkPrompt.trim()
  ) {
    return null
  }

  return nextRunOutsideQuiet(item.schedule, null, item.timezone, now)
}

/** The commitment with the user's new check settings, as a new revision. Resuming clears failures. */
export function withCheckSettings(
  item: Commitment,
  input: SetCommitmentChecksInput,
  now: number,
): Commitment {
  validateCheckSettings(input)

  const resumed = item.checksPaused && !input.paused

  const after: Commitment = {
    ...item,
    checkPrompt: input.checkPrompt,
    schedule: input.schedule,
    timezone: input.timezone,
    checksPaused: input.paused,
    confirmResolve: input.confirmResolve ?? item.confirmResolve,
    pausedReason: input.paused ? item.pausedReason : null,
    failures: resumed ? 0 : item.failures,
    revision: item.revision + 1,
    updatedAt: now,
  }

  return { ...after, nextCheckAt: nextCheckAt(after, now) }
}

/** A check report applied: the commitment after it, and the outcome that counted. */
export interface CheckReportResult {
  after: Commitment
  outcome: CommitmentReport["outcome"]
}

/**
 * What one check report does to the commitment. `unchanged` keeps note and evidence; `progress`
 * records them; `needs_you` also waits on the user; `resolved` closes it, but only with evidence
 * (else it counts as failed), or with `confirmResolve` waits on the user to close it; `failed`
 * counts toward pausing checks after `MAX_CHECK_FAILURES`.
 */
export function applyCheckReport(
  before: Commitment,
  report: CommitmentReport,
  now: number,
): CheckReportResult {
  const outcome =
    report.outcome === "resolved" && !report.evidence.trim() ? "failed" : report.outcome

  const failures = outcome === "failed" ? before.failures + 1 : 0
  const paused = failures >= MAX_CHECK_FAILURES

  const base: Commitment = {
    ...before,
    failures,
    lastCheckAt: now,
    revision: before.revision + 1,
    updatedAt: now,
  }

  if (paused) {
    base.checksPaused = true
    base.pausedReason = FAILURES_PAUSED
    base.waitingOn = "user"
  }

  const after = observed(base, before, report, outcome)

  return { after: { ...after, nextCheckAt: nextCheckAt(after, now) }, outcome }
}

/**
 * A commitment found done: closed, or with `confirmResolve` still open, waiting on the user with the
 * resolution proposed. Pure; the bot's own resolve goes through it too.
 */
export function resolvedBy(item: Commitment): Commitment {
  if (!item.confirmResolve) return { ...item, status: "resolved", resolveProposed: false }

  return { ...item, waitingOn: "user", resolveProposed: true }
}

/** Note, evidence, status and who it waits on after a check's outcome. */
function observed(
  item: Commitment,
  before: Commitment,
  report: CommitmentReport,
  outcome: CommitmentReport["outcome"],
): Commitment {
  if (outcome === "unchanged") return item

  if (outcome === "failed") return { ...item, note: report.note }

  const recorded = { ...item, note: report.note, evidence: report.evidence || before.evidence }

  if (outcome === "resolved") return resolvedBy(recorded)

  if (outcome === "needs_you") return { ...recorded, waitingOn: "user" }

  return { ...recorded, waitingOn: before.waitingOn === "user" ? "external" : before.waitingOn }
}

/**
 * The message a check turn answers: what was approved, what to check, the condition, and the last
 * observation as information. The bot reports once with `commitment_report` and changes nothing.
 */
export function checkTurnPrompt(item: Commitment): string {
  return [
    `[Commitment check] ${item.title}`,
    `What to check: ${item.checkPrompt}`,
    `Finished when: ${item.condition}`,
    "Look with tools that only read; do not change anything anywhere. Then call commitment_report exactly once: unchanged if nothing new, progress for new evidence, needs_you for a blocker only the user can clear, resolved only with evidence that the whole condition is met, failed if you could not check. Never invent evidence.",
    `[Last observation · information]\n${item.note}${item.evidence ? `\nEvidence: ${item.evidence}` : ""}`,
  ].join("\n\n")
}
