import { parseBotAgentName } from "@vex/core/auth/access"
import { BOT_PAUSED_NOTE } from "@vex/core/bots/schema"
import { ROUTINE_FAILED_CALL, routineFailureCard } from "@vex/core/desk/desk"
import { finalReply } from "@vex/core/notify/turn-notice"
import { socketError } from "@vex/core/protocol/socket-error"
import {
  isStopReply,
  MAX_FAILURES,
  MISFIRE_GRACE_MS,
  ONCE_DONE,
  PUSH_WINDOW_MS,
  pushCapNote,
  runOutcome,
  stopWhenNote,
} from "@vex/core/routines/run-rules"
import { isTimezone, nextRunOutsideQuiet, scheduleError } from "@vex/core/routines/schedule"
import {
  type Routine,
  RoutineIdInput,
  RoutineSchedule,
  RoutineWatch,
  SaveRoutineInput,
  SetRoutinePausedInput,
} from "@vex/core/routines/schema"
import {
  checkInPrompt,
  isQuietReply,
  lineDiff,
  watchPrompt,
  watchSource,
  watchText,
} from "@vex/core/routines/watch"
import { reportedSection } from "@vex/core/tools/reported"
import { isUndefined } from "@vex/core/utils/guards"
import { sha256Text } from "@vex/core/utils/hash"
import { posthogEnabled, trackProductFeature } from "@vex/server/analytics/posthog"
import { recentActivity, threadMessages, turnOfClientId } from "@vex/server/chat/history-store"
import { createThread, openTurnOf, renameThread } from "@vex/server/chat/thread-store"
import type { RoutineRow } from "@vex/server/database/bot-agent"
import {
  claimRunClientId,
  clearRunClientId,
  deleteRoutine,
  insertRoutine,
  markRoutineRun,
  pauseRoutineWithReason,
  quietHoursOf,
  readableRoutines,
  recordRoutineRun,
  routineForScheduledRun,
  routineIdentityCurrent,
  type RoutineLimitRetryPayload,
  routineRow,
  routineRuns,
  scheduledRoutineConfigMatches,
  runsInFlight,
  runTurnFacts,
  setRoutineFailures,
  setRoutineNext,
  setRoutinePaused,
  setRunClientId,
  setWatchState,
  toRoutine,
  updateRoutine,
  watchStateCurrent,
} from "@vex/server/routines/routine-store"
import { recentReported } from "@vex/server/tools/reported-store"
import { webFetch } from "@vex/server/tools/web-fetch"

import { publishThreads } from "../conversation/events"
import { botIdOf, pushInbox } from "../conversation/inbox"
import { postBotCard } from "../desk"
import { limitOf, publishLimit } from "../execution/limits"
import type { BotHost } from "../host"
import { botPaused } from "../paused"
import type { BackgroundTurnInput } from "../types"

/** Routines: scheduled prompts in their own chats, watches, and how each run ends. */

export function listRoutines(host: BotHost): Routine[] {
  return readableRoutines(host.storage, botIdOf(host))
}

/** Creates a routine (with its own chat) or changes one, and schedules its next run. */
export async function saveRoutine(host: BotHost, input: SaveRoutineInput): Promise<Routine> {
  const routine = SaveRoutineInput.parse(input)

  if (!isTimezone(routine.timezone)) throw socketError("invalid_input", "Unknown timezone")

  const unreadable = scheduleError(routine.schedule)

  if (unreadable) throw socketError("invalid_input", `Custom schedule: ${unreadable}`)

  const now = Date.now()

  const nextAt = nextRunOutsideQuiet(
    routine.schedule,
    routine.quietHours ?? null,
    routine.timezone,
    now,
  )

  if (nextAt === null) {
    throw socketError("invalid_input", "That schedule never runs again. Pick a later date.")
  }

  const title = `Routine · ${routine.name}`
  let id = routine.id

  if (isUndefined(id)) {
    const threadId = createThread(host.storage, now)

    renameThread(host.storage, threadId, title)
    id = insertRoutine(host.storage, routine, threadId, nextAt, now)
  } else {
    const row = routineRow(host.storage, id)

    if (!row) throw socketError("not_found", "No such routine")

    updateRoutine(host.storage, id, routine, nextAt)
    renameThread(host.storage, row.thread_id, title)
  }

  await host.schedule(new Date(nextAt), "runRoutine", { id, at: nextAt })
  publishThreads(host)

  if (isUndefined(routine.id) && posthogEnabled(host.env)) {
    const owner = parseBotAgentName(host.name)

    if (owner) host.waitUntil(trackProductFeature(host.env, owner.userId, "routine_created"))
  }

  return routineOf(host, id)
}

export async function pauseRoutine(host: BotHost, input: SetRoutinePausedInput): Promise<Routine> {
  const { id, paused } = SetRoutinePausedInput.parse(input)
  const row = routineRow(host.storage, id)

  if (!row) throw socketError("not_found", "No such routine")

  setRoutinePaused(host.storage, id, paused)
  pushInbox(host)

  if (!paused) {
    const nextAt = nextRunOutsideQuiet(
      RoutineSchedule.parse(JSON.parse(row.schedule)),
      quietHoursOf(row),
      row.timezone,
      Date.now(),
    )

    if (nextAt === null) {
      setRoutinePaused(host.storage, id, true)

      throw socketError("invalid_input", "Its one run has passed. Edit the routine to a new date.")
    }

    setRoutineNext(host.storage, id, nextAt)
    await host.schedule(new Date(nextAt), "runRoutine", { id, at: nextAt })
  }

  return routineOf(host, id)
}

/** Deletes a routine; its chat stays, with its past runs. */
export function removeRoutine(host: BotHost, input: RoutineIdInput): void {
  const { id } = RoutineIdInput.parse(input)

  deleteRoutine(host.storage, id)
}

/** Runs a routine now, outside its schedule. Returns the chat it runs in. */
export function runRoutineNow(host: BotHost, input: RoutineIdInput) {
  const { id } = RoutineIdInput.parse(input)
  const row = routineRow(host.storage, id)

  if (!row) throw socketError("not_found", "No such routine")

  if (openTurnOf(host.storage, row.thread_id)) {
    throw socketError("busy", "This routine is already running")
  }

  // The run's id is minted and stored now, so a restart before its turn starts still logs it.
  const at = Date.now()
  const clientId = runClientId(row.id, at)

  if (!claimRunClientId(host.storage, row, clientId)) {
    throw socketError("busy", "This routine is already running")
  }

  host.waitUntil(
    (async () => {
      try {
        if (!row.watch) {
          await runAndLog(host, row, routinePrompt(host, row), clientId)

          return
        }

        const check = await checkWatch(host, row, true).catch(() => null)

        if (check === "stale" || !watchCheckCurrent(host, row, check) || check?.prompt === null)
          return

        await runAndLog(host, row, check === null ? row.prompt : check.prompt, clientId)
      } finally {
        clearRunClientId(host.storage, row, clientId)
      }
    })(),
  )

  return { threadId: row.thread_id }
}

/**
 * Scheduled: one run of a routine. An alarm whose `at` is no longer the routine's `next_at` (it was
 * edited, paused or deleted since) does nothing. The next run is scheduled before this one starts.
 */
export async function runRoutine(
  host: BotHost,
  payload: { id: number; at: number },
): Promise<void> {
  const initial = routineRow(host.storage, payload.id)

  if (!initial || initial.paused === 1 || initial.next_at !== payload.at) return

  let row = initial

  const target: Pick<RoutineLimitRetryPayload, "id" | "identity" | "token"> = {
    id: row.id,
    identity: { threadId: row.thread_id, createdAt: row.created_at },
  }
  const nextAt = nextRunOutsideQuiet(
    RoutineSchedule.parse(JSON.parse(row.schedule)),
    quietHoursOf(row),
    row.timezone,
    Math.max(Date.now(), payload.at),
  )
  const configCurrent = () =>
    scheduledRoutineConfigMatches(row, routineForScheduledRun(host.storage, target), nextAt)

  if (nextAt === null) {
    // A one-off: this is its only run, so it pauses itself now and says so.
    pauseRoutineWithReason(host.storage, row.id, ONCE_DONE)
    const token = crypto.randomUUID()

    host.sql`UPDATE routines SET limit_retry_token = ${token} WHERE id = ${row.id}`
    target.token = token
    row = { ...row, limit_retry_token: token }
  } else {
    setRoutineNext(host.storage, row.id, nextAt)
    await host.schedule(new Date(nextAt), "runRoutine", { id: row.id, at: nextAt })

    if (!configCurrent()) return
  }

  // Woken long after the run was due (asleep or down): skip it unless the routine asks for one
  // late run. Only this run is caught up, never every one it missed.
  if (Date.now() - payload.at > MISFIRE_GRACE_MS && row.missed === "skip") {
    recordRoutineRun(host.storage, row.id, {
      at: Date.now(),
      outcome: "skipped",
      note: "Missed while offline",
    })

    return
  }

  // The user paused the whole bot: this run is skipped and logged; the schedule carries on.
  const paused = await botPaused(host)

  if (!configCurrent()) return

  if (paused) {
    recordRoutineRun(host.storage, row.id, {
      at: Date.now(),
      outcome: "skipped",
      note: BOT_PAUSED_NOTE,
    })

    return
  }

  // The previous run is still going: skip this one rather than queue behind it.
  if (openTurnOf(host.storage, row.thread_id)) {
    recordRoutineRun(host.storage, row.id, {
      at: Date.now(),
      outcome: "skipped",
      note: "Its chat was busy",
    })

    return
  }

  // The run goes on after this alarm returns, so one long turn never holds up the bot's other
  // schedules; its client id is stored before the turn starts, so a replayed alarm finds it.
  if (!row.watch) {
    host.waitUntil(fireRoutine(host, row, payload.at, routinePrompt(host, row)))

    return
  }

  host.waitUntil(watchAndFire(host, row, payload.at, configCurrent))
}

/** A watch run: the bot runs only when its page changed; a first check just records the page. */
async function watchAndFire(
  host: BotHost,
  row: RoutineRow,
  at: number,
  configCurrent: () => boolean,
): Promise<void> {
  const check = await checkWatch(host, row, false, configCurrent).catch(() => null)

  if (check === "stale" || !configCurrent() || !watchCheckCurrent(host, row, check)) return

  if (check === null) {
    recordRoutineRun(host.storage, row.id, {
      at: Date.now(),
      outcome: "watch_failed",
      note: "Could not check the watch source. Check its URL or command.",
    })

    return
  }

  if (check.prompt !== null) {
    await fireRoutine(host, row, at, check.prompt)

    return
  }

  recordRoutineRun(host.storage, row.id, {
    at: check.at,
    outcome: row.watch_hash === null ? "baseline" : "unchanged",
    note: null,
  })
}

interface WatchCheck {
  at: number
  hash: string
  text: string
  prompt: string | null
}

function watchCheckCurrent(host: BotHost, row: RoutineRow, check: WatchCheck | null): boolean {
  return watchStateCurrent(
    host.storage,
    check === null
      ? row
      : { ...row, watch_hash: check.hash, watch_text: check.text, checked_at: check.at },
  )
}

/**
 * Fetches a watch routine's page and compares it with the last check. Returns the prompt for a
 * run when the page changed (or always, when `force`), else null. A superseded check saves nothing.
 */
export async function checkWatch(
  host: BotHost,
  row: RoutineRow,
  force: boolean,
  stillCurrent?: () => boolean,
): Promise<WatchCheck | "stale"> {
  const watch = RoutineWatch.parse(JSON.parse(row.watch ?? "null"))

  const text = watchText(
    "url" in watch ? await webFetch(watch.url) : await commandOutput(host, watch.command),
  )

  const hash = await sha256Text(text)

  if (stillCurrent && !stillCurrent()) return "stale"

  // Even identical results checked in the same millisecond must advance the baseline snapshot.
  const at = Math.max(Date.now(), (row.checked_at ?? -1) + 1)
  const accepted = setWatchState(host.storage, row, { hash, text, at })

  if (!accepted) return "stale"

  const changed = row.watch_hash !== null && row.watch_hash !== hash

  return {
    at,
    hash,
    text,
    prompt:
      changed || force
        ? watchPrompt(row.prompt, watchSource(watch), lineDiff(row.watch_text ?? "", text), text)
        : null,
  }
}

/** A watch command's output, run in this bot's folder in the user's sandbox. */
export async function commandOutput(host: BotHost, command: string): Promise<string> {
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const { exitCode, output } = await host.env.SANDBOX.getByName(owner.userId).runCommand(
    command,
    `/workspace/${owner.botId}`,
  )

  return exitCode === 0 ? output : `${output}\n(exit code ${exitCode})`
}

/**
 * Posts the routine's prompt (with a watch's changes) into its chat; runs it in the background.
 * The turn is admitted before the first await, so a caller may hand the rest to `waitUntil`.
 */
export async function fireRoutine(
  host: BotHost,
  row: RoutineRow,
  at: number,
  prompt: string,
): Promise<boolean> {
  const clientId = runClientId(row.id, at)

  // Stored before the turn starts and cleared once the run is logged: a restart in between leaves
  // it set, and `repairRoutineRuns` logs that run against this same turn.
  if (!claimRunClientId(host.storage, row, clientId)) return false

  try {
    await runAndLog(host, row, prompt, clientId)

    return true
  } finally {
    clearRunClientId(host.storage, row, clientId)
  }
}

/** One routine run's turn, then its log entry, failure count and self-pause. */
async function runAndLog(
  host: BotHost,
  row: RoutineRow,
  prompt: string,
  clientId: string,
): Promise<void> {
  const startedAt = Date.now()

  markRoutineRun(host.storage, row.id, startedAt)

  const turn: BackgroundTurnInput = {
    threadId: row.thread_id,
    text: row.stop_when ? `${prompt}\n\n${stopWhenNote(row.stop_when)}` : prompt,
    clientId,
    // The user wrote the prompt, but a background run trusts nothing it is told anyway.
    origin: "synthetic",
    label: row.name,
    reportsFailure: true,
  }

  if (row.check_in === 1) turn.quiet = isQuietReply

  const run = await host.backgroundTurn(turn)

  // The old thread keeps its turn, but a replacement routine must not inherit its result.
  if (!routineIdentityCurrent(host.storage, row)) return

  if (run.status === "busy") {
    recordRoutineRun(host.storage, row.id, {
      at: Date.now(),
      outcome: "skipped",
      note: "Its chat was busy",
    })

    return
  }

  // A replayed alarm already started a turn. Routines do not use the delegation watchdog.
  if (run.status !== "ran") return

  const { reply } = run
  const facts = runTurnFacts(host.storage, run.turnId)
  const limit = limitOf(host, row.thread_id)

  // The engine's usage limit stopped the run: not the routine's fault, so no failure counts.
  if (facts.failed && limit && limit.resetsAt > startedAt) {
    await routineHitLimit(host, row, limit.resetsAt)

    return
  }

  const failed = facts.failed || facts.reportedFailure !== null
  const outcome = runOutcome({ failed, reply, blocked: facts.blocked })

  recordRoutineRun(host.storage, row.id, {
    at: Date.now(),
    outcome,
    note: facts.reportedFailure,
  })

  const failures = setRoutineFailures(host.storage, row.id, failed)

  // A failed run waits on the user as a Desk card (its push is the run's only notice).
  if (failed) {
    const error =
      facts.reportedFailure ?? finalReply(threadMessages(host.storage, row.thread_id), run.turnId)

    await postBotCard(host, {
      threadId: row.thread_id,
      turnId: run.turnId,
      callId: ROUTINE_FAILED_CALL,
      card: routineFailureCard({ name: row.name, prompt: row.prompt }, error),
    })

    if (!routineIdentityCurrent(host.storage, row)) return
  }

  if (failures >= MAX_FAILURES) {
    pauseRoutineWithReason(
      host.storage,
      row.id,
      `Paused after ${MAX_FAILURES} failed runs in a row. Check its chat, then resume it.`,
    )
  } else if (row.stop_when && isStopReply(reply)) {
    pauseRoutineWithReason(host.storage, row.id, `Finished: ${row.stop_when}`)
  }

  pushInbox(host)
}

/**
 * A routine run that hit the engine's usage limit. Its chat does not "carry on" in the
 * foreground; the routine either runs once more after the reset (`wait`) or skips this run.
 */
export async function routineHitLimit(
  host: BotHost,
  row: RoutineRow,
  resetsAt: number,
): Promise<void> {
  host.sql`UPDATE usage_limits SET auto_resume = 0 WHERE thread_id = ${row.thread_id}`
  publishLimit(host, row.thread_id)

  const once = row.limit_retry_token !== null
  const current = once ? routineRow(host.storage, row.id) : null
  const wait =
    row.on_limit === "wait" && (!once || current?.limit_retry_token === row.limit_retry_token)
  const token = once && wait ? crypto.randomUUID() : undefined

  if (token) host.sql`UPDATE routines SET limit_retry_token = ${token} WHERE id = ${row.id}`

  recordRoutineRun(host.storage, row.id, {
    at: Date.now(),
    outcome: "skipped",
    note: wait
      ? `Usage limit reached; runs again after it resets (${new Date(resetsAt).toUTCString()})`
      : "Usage limit reached; this run was skipped",
  })

  if (wait) {
    // After `resumeAfterLimit` (reset + 30 s) has lifted the limit.
    const payload: RoutineLimitRetryPayload = {
      id: row.id,
      at: resetsAt,
      identity: { threadId: row.thread_id, createdAt: row.created_at },
    }

    if (token) payload.token = token

    await host.schedule(new Date(resetsAt + 60_000), "runRoutineAfterLimit", payload)
  }

  pushInbox(host)
}

/** Scheduled: a routine's run, again, once the usage limit that stopped it has reset. */
export async function runRoutineAfterLimit(
  host: BotHost,
  payload: RoutineLimitRetryPayload,
): Promise<void> {
  const initial = routineForScheduledRun(host.storage, payload)

  if (!initial || (!payload.token && openTurnOf(host.storage, initial.thread_id))) return

  // Older alarms can find their row by id, but cannot follow a replacement during this callback.
  const retry = payload.identity
    ? payload
    : { ...payload, identity: { threadId: initial.thread_id, createdAt: initial.created_at } }

  const paused = await botPaused(host)
  const row = routineForScheduledRun(host.storage, retry)

  if (!row) return

  // A replay of this alarm cannot clear the winner's token or queue another retry.
  if (row.run_client_id === runClientId(row.id, payload.at)) return

  if (paused) {
    recordRoutineRun(host.storage, row.id, {
      at: Date.now(),
      outcome: "skipped",
      note: BOT_PAUSED_NOTE,
    })

    if (payload.token) {
      host.sql`UPDATE routines SET limit_retry_token = NULL
        WHERE id = ${row.id} AND limit_retry_token = ${payload.token}`
    }

    return
  }

  if (
    payload.token &&
    (openTurnOf(host.storage, row.thread_id) || host.state.pendingClosures.has(row.thread_id))
  ) {
    const deadline = payload.at + 6 * 60_000
    const now = Date.now()

    if (now < deadline) {
      await host.schedule(new Date(Math.min(now + 30_000, deadline)), "runRoutineAfterLimit", retry)
    } else {
      recordRoutineRun(host.storage, row.id, {
        at: now,
        outcome: "skipped",
        note: "Its chat stayed busy after the usage limit reset",
      })
      host.sql`UPDATE routines SET limit_retry_token = NULL
        WHERE id = ${row.id} AND limit_retry_token = ${payload.token}`
      pushInbox(host)
    }

    return
  }

  // Claim synchronously, then let the alarm return while the turn runs.
  const fired = fireRoutine(host, row, payload.at, routinePrompt(host, row))

  const clearToken = async () => {
    const claimed = await fired

    if (claimed && payload.token && routineIdentityCurrent(host.storage, row)) {
      host.sql`UPDATE routines SET limit_retry_token = NULL
        WHERE id = ${row.id} AND limit_retry_token = ${payload.token}`
    }
  }

  host.waitUntil(clearToken())
}

/** A run's client id: one per routine and due time, so a replayed alarm finds the same turn. */
export const runClientId = (routineId: number, at: number) => `routine:${routineId}:${at}`

/**
 * After a restart (`onStart`): logs each routine run the restart cut off, found by the client id
 * stored before its turn. A run whose turn had started points at that turn's chat; one that had
 * not started is skipped. Neither counts toward the routine's failures.
 */
export function repairRoutineRuns(host: BotHost): void {
  for (const row of runsInFlight(host.storage)) {
    const started =
      row.run_client_id !== null && turnOfClientId(host.storage, row.run_client_id) !== null

    recordRoutineRun(host.storage, row.id, {
      at: Date.now(),
      outcome: started ? "failed" : "skipped",
      note: started
        ? "Cut off by a restart. Its chat shows how far it got."
        : "Cut off by a restart before it started.",
    })
    setRunClientId(host.storage, row.id, null)
  }
}

/** The routine whose chat this is, or null for any other chat. */
export function routineOfThread(host: BotHost, threadId: number): number | null {
  const [row] = host.sql<{ id: number }>`SELECT id FROM routines WHERE thread_id = ${threadId}`

  return row?.id ?? null
}

/** A routine's turn text: its prompt, or for a check-in the prompt with recent activity. */
export function routinePrompt(host: BotHost, row: RoutineRow): string {
  const prompt =
    row.check_in === 1
      ? checkInPrompt(row.prompt, recentActivity(host.storage, row.thread_id))
      : row.prompt

  const notes = [
    reportedSection(recentReported(host.storage)),
    pushCapNote(recentPushes(host)),
  ].filter(Boolean)

  return [prompt, ...notes].join("\n\n")
}

/** Background replies that pushed in the last day; older entries are dropped as they are read. */
export function recentPushes(host: BotHost): number {
  const since = Date.now() - PUSH_WINDOW_MS

  host.sql`DELETE FROM background_pushes WHERE at <= ${since}`

  return host.sql<{ n: number }>`SELECT COUNT(*) AS n FROM background_pushes`[0]?.n ?? 0
}

export function routineOf(host: BotHost, id: number): Routine {
  const row = routineRow(host.storage, id)

  if (!row) throw socketError("not_found", "No such routine")

  return toRoutine(row, botIdOf(host), routineRuns(host.storage, row.id))
}
