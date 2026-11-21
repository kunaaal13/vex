import { afterEach, describe, expect, spyOn, test } from "bun:test"

import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { BOT_AGENT_MIGRATIONS } from "../database/bot-agent"
import { applyMigrations } from "../lib/sqlite/migrations"
import {
  deleteRoutine,
  insertRoutine,
  readableRoutines,
  recordRoutineRun,
  routineRow,
  routineRuns,
  runsInFlight,
  runTurnFacts,
  setRunClientId,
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
