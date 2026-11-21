import { afterEach, describe, expect, spyOn, test } from "bun:test"

import { ONCE_DONE } from "@vex/core/routines/run-rules"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { BOT_AGENT_MIGRATIONS } from "../database/bot-agent"
import { applyMigrations } from "../lib/sqlite/migrations"
import {
  claimRunClientId,
  clearRunClientId,
  deleteRoutine,
  insertRoutine,
  pauseRoutineWithReason,
  readableRoutines,
  recordRoutineRun,
  routineForScheduledRun,
  routineIdentityCurrent,
  routineRow,
  routineRuns,
  runsInFlight,
  runTurnFacts,
  scheduledRoutineConfigMatches,
  setRoutineNext,
  setRoutinePaused,
  setRunClientId,
  setWatchState,
  updateRoutine,
  watchStateCurrent,
} from "./routine-store"

const cleanup: (() => void)[] = []

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)
  storage.sql.exec("INSERT INTO threads (id, title, created_at) VALUES (1, 'Routine', 0)")

  return storage
}

function addTurn(storage: DurableObjectStorage, id: number, outcome: string | null) {
  storage.sql.exec(
    "INSERT INTO turns (id, thread_id, started_at, ended_at, outcome) VALUES (?, 1, ?, ?, ?)",
    id,
    id * 10,
    outcome ? id * 10 + 5 : null,
    outcome,
  )
}

function addToolEnd(storage: DurableObjectStorage, turnId: number, ok: boolean, output: string) {
  storage.sql.exec(
    "INSERT INTO events (thread_id, turn_id, at, type, payload) VALUES (1, ?, ?, 'tool_end', ?)",
    turnId,
    turnId * 10 + 1,
    JSON.stringify({ type: "tool_end", callId: "call", ok, output }),
  )
}

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

describe("runTurnFacts", () => {
  test("a clean finished turn is neither failed nor blocked", () => {
    const storage = setup()

    addTurn(storage, 1, "done")
    addToolEnd(storage, 1, true, "fetched")
    expect(runTurnFacts(storage, 1)).toEqual({
      failed: false,
      blocked: false,
      reportedFailure: null,
    })
  })

  test("an errored turn counts as failed", () => {
    const storage = setup()

    addTurn(storage, 1, "error")
    expect(runTurnFacts(storage, 1)).toEqual({
      failed: true,
      blocked: false,
      reportedFailure: null,
    })
  })

  test("only a permission block counts as blocked, not any failed call", () => {
    const storage = setup()

    addTurn(storage, 1, "done")
    addToolEnd(storage, 1, false, "Network error")
    expect(runTurnFacts(storage, 1).blocked).toBe(false)
    storage.sql.exec(
      `INSERT INTO permission_audits (
        id, thread_id, turn_id, tool_name, category, summary, verdict, reason, reviewer, created_at
      ) VALUES ('pa-1', 1, 1, 'slack__post', 'external_communication', 'Post to Slack', 'hard_block', 'Blocked', 'standing-rule', 10)`,
    )
    expect(runTurnFacts(storage, 1).blocked).toBe(true)
  })

  test("a run that reported a failure carries its reason", () => {
    const storage = setup()

    addTurn(storage, 1, "done")
    storage.sql.exec(
      "INSERT INTO events (thread_id, turn_id, at, type, payload) VALUES (1, 1, 11, 'tool_start', ?)",
      JSON.stringify({
        type: "tool_start",
        callId: "f",
        name: "routine_report_failure",
        input: { reason: "The status page is down" },
      }),
    )
    expect(runTurnFacts(storage, 1).reportedFailure).toBe("The status page is down")
  })

  test("facts are keyed by the run's own turn, not other turns in the chat", () => {
    const storage = setup()

    addTurn(storage, 1, "error")
    storage.sql.exec(
      `INSERT INTO permission_audits (
        id, thread_id, turn_id, tool_name, category, summary, verdict, reason, reviewer, created_at
      ) VALUES ('pa-2', 1, 1, 'slack__post', 'external_communication', 'Post to Slack', 'hard_block', 'Blocked', 'standing-rule', 10)`,
    )
    addTurn(storage, 2, "done")
    expect(runTurnFacts(storage, 2)).toEqual({
      failed: false,
      blocked: false,
      reportedFailure: null,
    })
    expect(runTurnFacts(storage, 3)).toEqual({
      failed: false,
      blocked: false,
      reportedFailure: null,
    })
  })
})

describe("runs in flight", () => {
  test("a run's client id stays set until it is cleared, so a restart can find its turn", () => {
    const storage = setup()

    const id = insertRoutine(
      storage,
      {
        name: "Digest",
        prompt: "Sum up",
        schedule: { kind: "cron", expression: "0 9 * * 1-5" },
        timezone: "UTC",
      },
      1,
      100,
      0,
    )

    expect(runsInFlight(storage)).toEqual([])
    setRunClientId(storage, id, "routine:1:100")
    expect(runsInFlight(storage).map((row) => row.run_client_id)).toEqual(["routine:1:100"])
    setRunClientId(storage, id, null)
    expect(runsInFlight(storage)).toEqual([])
    expect(routineRow(storage, id)?.schedule).toBe('{"kind":"cron","expression":"0 9 * * 1-5"}')
  })

  test("deleting a routine drops its run log, so a routine reusing the id starts clean", () => {
    const storage = setup()

    const fields = {
      name: "Digest",
      prompt: "Sum up",
      schedule: { kind: "daily" as const, time: "09:00" },
      timezone: "UTC",
    }

    const id = insertRoutine(storage, fields, 1, 100, 0)

    recordRoutineRun(storage, id, { at: 1, outcome: "messaged", note: null })
    deleteRoutine(storage, id)

    expect(routineRuns(storage, insertRoutine(storage, fields, 1, 100, 0))).toEqual([])
  })

  test("a current routine clears its exact marker but a prior completion cannot clear the newer marker", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const row = watchRow(storage, id)
    const earlier = `routine:${id}:100`
    const later = `routine:${id}:200`

    setRunClientId(storage, id, earlier)
    setRunClientId(storage, id, later)

    expect(routineIdentityCurrent(storage, row)).toBe(true)
    expect(clearRunClientId(storage, row, earlier)).toBe(false)
    expect(watchRow(storage, id).run_client_id).toBe(later)
    expect(clearRunClientId(storage, row, later)).toBe(true)
    expect(watchRow(storage, id).run_client_id).toBeNull()
  })

  test("a deleted routine cannot clear a replacement's marker even if both markers match", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const old = watchRow(storage, id)
    const clientId = `routine:${id}:100`

    setRunClientId(storage, id, clientId)
    deleteRoutine(storage, id)

    expect(routineIdentityCurrent(storage, old)).toBe(false)
    expect(clearRunClientId(storage, old, clientId)).toBe(false)

    storage.sql.exec("INSERT INTO threads (id, title, created_at) VALUES (2, 'Replacement', 1)")
    expect(insertRoutine(storage, WATCH_FIELDS, 2, 100, 1)).toBe(id)
    setRunClientId(storage, id, clientId)

    expect(routineIdentityCurrent(storage, old)).toBe(false)
    expect(clearRunClientId(storage, old, clientId)).toBe(false)
    expect(watchRow(storage, id).run_client_id).toBe(clientId)
  })
})

const WATCH_FIELDS = {
  name: "Fixture watch",
  prompt: "Read the fixture",
  schedule: { kind: "daily", time: "09:00" },
  timezone: "UTC",
  watch: { url: "https://first.test/status" },
} as const

function watchRow(storage: DurableObjectStorage, id: number) {
  const row = routineRow(storage, id)

  if (!row) throw new Error("Expected a fixture watch")

  return row
}

describe("scheduled routine eligibility", () => {
  test("a callback ignores its own schedule advance but declines a same-row prompt or schedule edit", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const expected = watchRow(storage, id)
    const target = { id, identity: { threadId: 1, createdAt: 1 } }

    setRoutineNext(storage, id, 200)
    expect(
      scheduledRoutineConfigMatches(expected, routineForScheduledRun(storage, target), 200),
    ).toBe(true)

    updateRoutine(storage, id, { ...WATCH_FIELDS, prompt: "New instructions" }, 200)
    expect(
      scheduledRoutineConfigMatches(expected, routineForScheduledRun(storage, target), 200),
    ).toBe(false)

    updateRoutine(storage, id, WATCH_FIELDS, 300)
    expect(
      scheduledRoutineConfigMatches(expected, routineForScheduledRun(storage, target), 200),
    ).toBe(false)
  })

  test("a duplicate token callback cannot claim the winner's run or replace its recovery marker", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const token = "fixture-retry-token"
    const clientId = `routine:${id}:200`

    pauseRoutineWithReason(storage, id, ONCE_DONE)
    storage.sql.exec("UPDATE routines SET limit_retry_token = ? WHERE id = ?", token, id)

    const winner = watchRow(storage, id)
    const loser = watchRow(storage, id)

    expect(claimRunClientId(storage, winner, clientId)).toBe(true)
    expect(claimRunClientId(storage, loser, clientId)).toBe(false)
    expect(claimRunClientId(storage, loser, "another-run")).toBe(false)
    expect(runsInFlight(storage)).toEqual([
      expect.objectContaining({ run_client_id: clientId, limit_retry_token: token }),
    ])

    expect(clearRunClientId(storage, winner, clientId)).toBe(true)
    expect(claimRunClientId(storage, loser, "another-run")).toBe(true)
    expect(clearRunClientId(storage, winner, clientId)).toBe(false)
  })

  test("a bound retry keeps its routine, while an old unbound alarm can still find the initial row", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const legacy = { id, at: 100 }
    const initial = routineForScheduledRun(storage, legacy)

    if (!initial) throw new Error("Expected the initial retry row")

    const bound = {
      ...legacy,
      identity: { threadId: initial.thread_id, createdAt: initial.created_at },
    }

    expect(routineForScheduledRun(storage, bound)).toEqual(initial)
    expect(
      routineForScheduledRun(storage, { ...bound, identity: { threadId: 2, createdAt: 1 } }),
    ).toBeNull()
    expect(
      routineForScheduledRun(storage, { ...bound, identity: { threadId: 1, createdAt: 2 } }),
    ).toBeNull()

    deleteRoutine(storage, id)
    expect(routineForScheduledRun(storage, bound)).toBeNull()
    expect(insertRoutine(storage, WATCH_FIELDS, 1, 200, 2)).toBe(id)
    expect(routineForScheduledRun(storage, bound)).toBeNull()
    expect(routineForScheduledRun(storage, legacy)?.created_at).toBe(2)
  })

  test("a user pause blocks a scheduled run; only the exact one-off token allows an auto-paused run", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const legacy = { id, at: 100 }
    const bound = { ...legacy, identity: { threadId: 1, createdAt: 1 } }
    const token = "fixture-retry-token"

    expect(routineForScheduledRun(storage, bound)).not.toBeNull()
    setRoutinePaused(storage, id, true)
    expect(routineForScheduledRun(storage, bound)).toBeNull()

    pauseRoutineWithReason(storage, id, ONCE_DONE)
    storage.sql.exec("UPDATE routines SET limit_retry_token = ? WHERE id = ?", token, id)

    expect(routineForScheduledRun(storage, bound)).toBeNull()
    expect(routineForScheduledRun(storage, { ...bound, token })?.paused).toBe(1)
    expect(routineForScheduledRun(storage, { ...legacy, token })?.paused).toBe(1)
    expect(routineForScheduledRun(storage, { ...bound, token: "older-token" })).toBeNull()

    setRoutinePaused(storage, id, true)

    expect(routineForScheduledRun(storage, { ...bound, token })).toBeNull()
  })
})

describe("watch state compare-and-set", () => {
  test("the current watch can save its first baseline", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const expected = watchRow(storage, id)

    expect(watchStateCurrent(storage, expected)).toBe(true)
    expect(setWatchState(storage, expected, { hash: "initial", text: "fixture", at: 10 })).toBe(
      true,
    )

    const saved = watchRow(storage, id)

    expect(saved).toMatchObject({ watch_hash: "initial", watch_text: "fixture", checked_at: 10 })
    expect(watchStateCurrent(storage, expected)).toBe(false)
    expect(watchStateCurrent(storage, saved)).toBe(true)
  })

  test("editing or removing the watched source discards the previously prepared baseline", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const original = watchRow(storage, id)

    expect(setWatchState(storage, original, { hash: "initial", text: "fixture", at: 10 })).toBe(
      true,
    )

    const expected = watchRow(storage, id)
    const fetched = { hash: "older", text: "previous source", at: 20 }

    updateRoutine(
      storage,
      id,
      { ...WATCH_FIELDS, watch: { url: "https://second.test/status" } },
      200,
    )

    const edited = watchRow(storage, id)

    expect(edited).toMatchObject({ watch_hash: null, watch_text: null })
    expect(setWatchState(storage, expected, fetched)).toBe(false)
    expect(watchStateCurrent(storage, expected)).toBe(false)
    expect(watchRow(storage, id)).toEqual(edited)

    updateRoutine(storage, id, { ...WATCH_FIELDS, watch: null }, 300)

    const removed = watchRow(storage, id)

    expect(setWatchState(storage, edited, fetched)).toBe(false)
    expect(watchRow(storage, id)).toEqual(removed)
  })

  test("a deleted routine and a later routine reusing its id both reject the old baseline", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const expected = watchRow(storage, id)
    const fetched = { hash: "old", text: "earlier routine", at: 20 }

    deleteRoutine(storage, id)

    expect(setWatchState(storage, expected, fetched)).toBe(false)
    expect(watchStateCurrent(storage, expected)).toBe(false)
    expect(routineRow(storage, id)).toBeNull()
    expect(insertRoutine(storage, WATCH_FIELDS, 1, 200, 2)).toBe(id)

    const replacement = watchRow(storage, id)

    expect(setWatchState(storage, expected, fetched)).toBe(false)
    expect(watchRow(storage, id)).toEqual(replacement)
  })

  test("a winning check that saw identical content still invalidates older snapshots", () => {
    const storage = setup()
    const id = insertRoutine(storage, WATCH_FIELDS, 1, 100, 1)
    const original = watchRow(storage, id)

    expect(setWatchState(storage, original, { hash: "same", text: "same fixture", at: 10 })).toBe(
      true,
    )

    const expected = watchRow(storage, id)

    expect(setWatchState(storage, expected, { hash: "same", text: "same fixture", at: 11 })).toBe(
      true,
    )
    expect(setWatchState(storage, expected, { hash: "older", text: "older fixture", at: 12 })).toBe(
      false,
    )
    expect(watchStateCurrent(storage, expected)).toBe(false)
    expect(watchRow(storage, id)).toMatchObject({
      watch_hash: "same",
      watch_text: "same fixture",
      checked_at: 11,
    })
  })
})

describe("readable routines", () => {
  test("a row with unreadable JSON is skipped or degraded instead of failing the list", () => {
    const storage = setup()
    const fields = {
      name: "Morning",
      prompt: "Brief me",
      schedule: { kind: "daily" as const, time: "09:00" },
      timezone: "UTC",
    }
    const good = insertRoutine(storage, fields, 1, 100, 0)
    const brokenWatch = insertRoutine(storage, { ...fields, name: "Watch" }, 1, 100, 1)
    const brokenSchedule = insertRoutine(storage, { ...fields, name: "Broken" }, 1, 100, 2)
    const logged = spyOn(console, "error").mockImplementation(() => {})

    storage.sql.exec("UPDATE routines SET watch = '{not json' WHERE id = ?", brokenWatch)
    storage.sql.exec("UPDATE routines SET schedule = '{not json' WHERE id = ?", brokenSchedule)
    recordRoutineRun(storage, good, { at: 5, outcome: "messaged", note: null })
    storage.sql.exec("UPDATE routine_runs SET outcome = 'bogus' WHERE routine_id = ?", good)

    try {
      const routines = readableRoutines(storage, 3)

      expect(routines.map((routine) => routine.name)).toEqual(["Morning", "Watch"])
      expect(routines[1]?.watch).toBeNull()
      expect(routines[0]?.runs).toEqual([])
      expect(logged).toHaveBeenCalledTimes(1)
    } finally {
      logged.mockRestore()
    }
  })
})
