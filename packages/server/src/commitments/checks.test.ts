import { afterEach, describe, expect, test } from "bun:test"

import { checkTurnPrompt, FAILURES_PAUSED, MAX_CHECK_FAILURES } from "@vex/core/commitments/checks"
import type { CommitmentActor } from "@vex/core/protocol/commitments"
import { applyMigrations } from "@vex/server/database/durable-migrations"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  checkHistory,
  claimCheck,
  dueChecks,
  editCommitment,
  finishCheck,
  nextCheckDue,
  setCommitmentChecks,
  snoozeCommitment,
} from "./check-store"
import { createCommitment, getCommitment, listCommitments, updateCommitment } from "./store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const actor: CommitmentActor = { botId: 1, threadId: 2, turnId: 3, callId: "create" }
const HOUR = 60 * 60_000
const T0 = Date.UTC(2026, 10, 11, 9, 30)

/** A commitment the bot checks every hour. */
function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  const item = createCommitment(
    storage,
    {
      title: "Refund #482",
      condition: "Money received",
      waitingOn: "external",
      checkPrompt: "Look at the bank statement for the refund",
      schedule: { kind: "every", hours: 1 },
      timezone: "UTC",
    },
    actor,
    T0,
  )

  return { storage, item }
}

const bot = () => true

describe("scheduled checks", () => {
  test("a scheduled commitment has its next check, due once the time comes", () => {
    const { storage, item } = setup()

    expect(item.nextCheckAt).toBeGreaterThan(T0)
    expect(nextCheckDue(storage)).toBe(item.nextCheckAt)
    expect(dueChecks(storage, T0, bot)).toEqual([])
    expect(dueChecks(storage, (item.nextCheckAt ?? 0) + 1, bot)).toHaveLength(1)
  })

  test("a second Check now reuses the running check", () => {
    const { storage, item } = setup()

    expect(claimCheck(storage, item, T0).id).toBe(claimCheck(storage, item, T0 + 1).id)
  })

  test("a lost check is tried again under the same id once its lease ends", () => {
    const { storage, item } = setup()
    const check = claimCheck(storage, item, T0)
    const [first] = dueChecks(storage, T0, bot)

    expect(first?.id).toBe(check.id)
    expect(dueChecks(storage, T0 + 1, bot)).toEqual([])
    expect(dueChecks(storage, T0 + 21 * 60_000, bot)[0]?.id).toBe(check.id)
  })

  test("a deleted bot's commitments are not checked", () => {
    const { storage, item } = setup()

    expect(dueChecks(storage, (item.nextCheckAt ?? 0) + 1, () => false)).toEqual([])
  })
})

describe("check reports", () => {
  test("progress records note and evidence and plans the next check", () => {
    const { storage, item } = setup()
    const check = claimCheck(storage, item, T0)

    const done = finishCheck(
      storage,
      check.id,
      { outcome: "progress", note: "Refund initiated", evidence: "Bank ref 991" },
      7,
      T0 + 1000,
    )

    expect(done?.after).toMatchObject({
      note: "Refund initiated",
      evidence: "Bank ref 991",
      revision: 2,
      lastCheckAt: T0 + 1000,
    })
    expect(checkHistory(storage, item.id)[0]).toMatchObject({
      state: "finished",
      outcome: "progress",
      threadId: 7,
    })
    expect(finishCheck(storage, check.id, null, 7, T0 + 2000)).toBeNull()
  })

  test("resolved without evidence counts as failed; three failures pause checks", () => {
    const { storage, item } = setup()
    let current = item

    for (let index = 0; index < MAX_CHECK_FAILURES; index++) {
      const check = claimCheck(storage, current, T0 + index)

      finishCheck(
        storage,
        check.id,
        { outcome: "resolved", note: "Done", evidence: "" },
        1,
        T0 + index,
      )
      current = getCommitment(storage, item.id)
    }

    expect(current).toMatchObject({
      status: "open",
      failures: MAX_CHECK_FAILURES,
      checksPaused: true,
      pausedReason: FAILURES_PAUSED,
      waitingOn: "user",
      nextCheckAt: null,
    })
  })

  test("resolved with evidence closes it and stops checks", () => {
    const { storage, item } = setup()
    const check = claimCheck(storage, item, T0)

    const done = finishCheck(
      storage,
      check.id,
      { outcome: "resolved", note: "Paid", evidence: "Ref 1" },
      1,
      T0,
    )

    expect(done?.after).toMatchObject({ status: "resolved", nextCheckAt: null })
  })

  test("with ask before closing, a resolved check only proposes it until the user resolves", () => {
    const { storage, item } = setup()

    const asking = setCommitmentChecks(
      storage,
      {
        id: item.id,
        revision: 1,
        checkPrompt: item.checkPrompt,
        schedule: item.schedule,
        timezone: "UTC",
        paused: false,
        confirmResolve: true,
      },
      T0,
    )

    const check = claimCheck(storage, asking, T0)

    const done = finishCheck(
      storage,
      check.id,
      { outcome: "resolved", note: "Paid", evidence: "Ref 1" },
      1,
      T0,
    )

    expect(done?.after).toMatchObject({
      status: "open",
      waitingOn: "user",
      resolveProposed: true,
      evidence: "Ref 1",
      nextCheckAt: null,
    })

    const closed = updateCommitment(
      storage,
      { id: item.id, revision: 3, action: "resolve", note: "Confirmed", evidence: "" },
      null,
      T0,
    )

    expect(closed.after).toMatchObject({ status: "resolved", resolveProposed: false })
  })

  test("with ask before closing, the bot's own resolve only proposes it", () => {
    const { storage, item } = setup()

    setCommitmentChecks(
      storage,
      {
        id: item.id,
        revision: 1,
        checkPrompt: item.checkPrompt,
        schedule: item.schedule,
        timezone: "UTC",
        paused: false,
        confirmResolve: true,
      },
      T0,
    )

    const proposed = updateCommitment(
      storage,
      { id: item.id, revision: 2, action: "resolve", note: "Paid", evidence: "Ref 1" },
      { ...actor, callId: "resolve" },
      T0,
    )

    expect(proposed.after).toMatchObject({ status: "open", resolveProposed: true })
  })

  test("a change while the check ran supersedes its report", () => {
    const { storage, item } = setup()
    const check = claimCheck(storage, item, T0)

    updateCommitment(
      storage,
      { id: item.id, revision: 1, action: "update", note: "User note", evidence: "" },
      null,
      T0,
    )

    expect(
      finishCheck(storage, check.id, { outcome: "progress", note: "x", evidence: "" }, 1, T0),
    ).toBeNull()
    expect(checkHistory(storage, item.id)[0]?.state).toBe("superseded")
  })
})

describe("snooze", () => {
  test("a snooze is a new revision; a past time clears it", () => {
    const { storage, item } = setup()
    const snoozed = snoozeCommitment(storage, { id: item.id, revision: 1, until: T0 + HOUR }, T0)

    expect(snoozed).toMatchObject({ snoozedUntil: T0 + HOUR, revision: 2 })
    expect(
      snoozeCommitment(storage, { id: item.id, revision: 2, until: T0 - 1 }, T0).snoozedUntil,
    ).toBeNull()
    expect(() => snoozeCommitment(storage, { id: item.id, revision: 1, until: null }, T0)).toThrow(
      "changed",
    )
  })
})

describe("edit and reassign", () => {
  test("edits the scope and its own quiet hours as one revision", () => {
    const { storage, item } = setup()
    const quietHours = { start: "18:00", end: "09:00" }

    const edited = editCommitment(
      storage,
      { id: item.id, revision: 1, title: "Refund #483", condition: "Money back", quietHours },
      null,
      T0,
    )

    expect(edited).toMatchObject({ title: "Refund #483", condition: "Money back", quietHours })
    expect(edited.revision).toBe(2)
    expect(() => editCommitment(storage, { id: item.id, revision: 1 }, null, T0)).toThrow("changed")
  })

  test("a new bot takes over in its own chat; the old bot's running check is superseded", () => {
    const { storage, item } = setup()
    const check = claimCheck(storage, item, T0)
    const moved = editCommitment(storage, { id: item.id, revision: 1, botId: 7 }, 40, T0)

    expect(moved).toMatchObject({ botId: 7, threadId: 40, revision: 2 })
    expect(listCommitments(storage, { botId: 7 }).map((entry) => entry.id)).toEqual([item.id])
    expect(listCommitments(storage, { botId: 1 })).toEqual([])
    expect(checkHistory(storage, item.id).find((row) => row.id === check.id)?.state).toBe(
      "superseded",
    )
    expect(() => editCommitment(storage, { id: item.id, revision: 2, botId: 8 }, null, T0)).toThrow(
      "no chat",
    )
  })

  test("a takeover resumes checks the old bot's failures paused", () => {
    const { storage, item } = setup()

    let current = item

    for (let failure = 0; failure < MAX_CHECK_FAILURES; failure += 1) {
      const check = claimCheck(storage, current, T0)

      finishCheck(storage, check.id, null, 2, T0)
      current = getCommitment(storage, item.id)
    }

    expect(current.pausedReason).toBe(FAILURES_PAUSED)

    const moved = editCommitment(
      storage,
      { id: item.id, revision: current.revision, botId: 7 },
      40,
      T0,
    )

    expect(moved).toMatchObject({ checksPaused: false, pausedReason: null, failures: 0 })
    expect(moved.nextCheckAt).toBeGreaterThan(T0)
  })
})

describe("check settings", () => {
  test("pausing stops checks and resuming clears failures", () => {
    const { storage, item } = setup()

    const paused = setCommitmentChecks(
      storage,
      {
        id: item.id,
        revision: 1,
        checkPrompt: item.checkPrompt,
        schedule: item.schedule,
        timezone: "UTC",
        paused: true,
      },
      T0,
    )

    expect(paused.nextCheckAt).toBeNull()

    const resumed = setCommitmentChecks(
      storage,
      {
        id: item.id,
        revision: 2,
        checkPrompt: item.checkPrompt,
        schedule: item.schedule,
        timezone: "UTC",
        paused: false,
      },
      T0,
    )

    expect(resumed).toMatchObject({ checksPaused: false, failures: 0 })
    expect(resumed.nextCheckAt).not.toBeNull()
  })

  test("a schedule needs instructions, an hour at least, and a real timezone", () => {
    const { storage, item } = setup()
    const base = { id: item.id, revision: 1, paused: false, timezone: "UTC" }

    expect(() =>
      setCommitmentChecks(
        storage,
        { ...base, checkPrompt: "", schedule: { kind: "daily", time: "09:00" } },
        T0,
      ),
    ).toThrow("Say what the bot should check")
    expect(() =>
      setCommitmentChecks(
        storage,
        { ...base, checkPrompt: "x", schedule: { kind: "minutes", minutes: 10 } },
        T0,
      ),
    ).toThrow("at most once an hour")
    expect(() =>
      setCommitmentChecks(
        storage,
        { ...base, checkPrompt: "x", schedule: null, timezone: "Mars/Base" },
        T0,
      ),
    ).toThrow("not a timezone")
  })

  test("the check prompt carries the scope and the last observation as information", () => {
    const { item } = setup()
    const prompt = checkTurnPrompt(item)

    expect(prompt).toContain("Look at the bank statement")
    expect(prompt).toContain("Finished when: Money received")
    expect(prompt).toContain("commitment_report exactly once")
    expect(prompt).toContain("[Last observation · information]")
  })
})

test("hourly checks land an hour apart", () => {
  const { item } = setup()

  expect((item.nextCheckAt ?? 0) - T0).toBeLessThanOrEqual(HOUR)
})
