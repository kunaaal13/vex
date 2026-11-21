import { afterEach, describe, expect, spyOn, test } from "bun:test"

import {
  changeCommitment,
  commitmentNoticeCurrent,
  commitmentNoticeNeeded,
  HISTORY_LIMIT,
  RECENT_CLOSED_LIMIT,
} from "@vex/core/commitments/lifecycle"
import { Commitment, type CommitmentActor } from "@vex/core/commitments/schema"
import { commitmentToolCommand } from "@vex/core/commitments/tools"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { USER_HUB_MIGRATIONS } from "../database/user-hub"
import { applyMigrations } from "../lib/sqlite/migrations"
import {
  COMMAND_RETENTION_MS,
  commitmentHistory,
  createCommitment,
  getCommitment,
  listCommitments,
  pruneCommitmentCommands,
  updateCommitment,
} from "./store"

/** The migrations from the real status/waiting_on columns on (incl. `commitment_commands`). */
const cleanup: (() => void)[] = []

const actor: CommitmentActor = { botId: 1, threadId: 2, turnId: 3, callId: "create" }

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  const item = createCommitment(
    storage,
    {
      title: "Refund #482",
      condition: "Money received, not merely approved",
      waitingOn: "external",
    },
    actor,
    1000,
  )

  return { storage, item }
}

/** Writes a created commitment the way the store did before `commitment_commands` existed. */
function createCommitmentBeforeCommands(storage: DurableObjectStorage) {
  const item = {
    id: "0b9a3c1e-2f4d-4e6a-8b7c-9d0e1f2a3b4c",
    botId: 1,
    threadId: 2,
    title: "Refund",
    condition: "Money received",
    status: "open" as const,
    waitingOn: "external" as const,
    note: "Tracking started.",
    evidence: "",
    revision: 1,
    createdAt: 1000,
    updatedAt: 1000,
  }

  const json = JSON.stringify(item)

  storage.sql.exec(
    "INSERT INTO commitments (id, bot_id, status, waiting_on, updated_at, snapshot) VALUES (?, 1, 'open', 'external', 1000, ?)",
    item.id,
    json,
  )
  storage.sql.exec(
    "INSERT INTO commitment_events (commitment_id, at, actor, action, command_key, snapshot) VALUES (?, 1000, 'bot:1', 'create', ?, ?)",
    item.id,
    "bot:1:2:3:create",
    json,
  )

  // Stored before checks existed; reading it back fills in their defaults.
  return Commitment.parse(item)
}

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

describe("commitment lifecycle", () => {
  test("migrations apply once, approved creation is idempotent", () => {
    const { storage, item } = setup()

    applyMigrations(storage, USER_HUB_MIGRATIONS)

    const replay = createCommitment(
      storage,
      { title: "Changed retry", condition: "ignored", waitingOn: "bot" },
      actor,
      2000,
    )

    expect(replay).toEqual(item)
    expect(listCommitments(storage)).toHaveLength(1)
    expect(commitmentHistory(storage, item.id)).toHaveLength(1)
  })

  test("bot resolution needs evidence and cannot mutate another bot's work", () => {
    const { storage, item } = setup()

    const input = {
      id: item.id,
      revision: 1,
      action: "resolve" as const,
      note: "Refund arrived",
      evidence: "",
    }

    expect(() => updateCommitment(storage, input, { ...actor, callId: "resolve" }, 2000)).toThrow(
      "evidence",
    )
    expect(() =>
      updateCommitment(
        storage,
        { ...input, evidence: "Bank transaction #91" },
        { ...actor, botId: 9 },
        2000,
      ),
    ).toThrow("responsible bot")
    expect(getCommitment(storage, item.id)).toEqual(item)
    expect(commitmentHistory(storage, item.id)).toHaveLength(1)
  })

  test("late checks cannot overwrite user cancellation; only user can reopen", () => {
    const { storage, item } = setup()

    updateCommitment(
      storage,
      { id: item.id, revision: 1, action: "cancel", note: "No longer needed", evidence: "" },
      null,
      2000,
    )
    expect(() =>
      updateCommitment(
        storage,
        { id: item.id, revision: 1, action: "resolve", note: "Done", evidence: "Reference" },
        { ...actor, callId: "late" },
        3000,
      ),
    ).toThrow("changed")
    expect(() =>
      updateCommitment(
        storage,
        { id: item.id, revision: 2, action: "reopen", note: "Again", evidence: "" },
        { ...actor, callId: "reopen" },
        3000,
      ),
    ).toThrow("Only you")

    const result = updateCommitment(
      storage,
      { id: item.id, revision: 2, action: "reopen", note: "Please continue", evidence: "" },
      null,
      4000,
    )

    expect(result.after.status).toBe("open")
    expect(result.after.revision).toBe(3)
    expect(commitmentHistory(storage, item.id)).toHaveLength(3)
  })

  test("completed bot command can replay without another event", () => {
    const { storage, item } = setup()
    const command = { ...actor, callId: "update" }

    const input = {
      id: item.id,
      revision: 1,
      action: "update" as const,
      note: "Still waiting",
      evidence: "",
    }

    const first = updateCommitment(storage, input, command, 2000)
    const again = updateCommitment(storage, input, command, 3000)

    expect(again.replay).toBe(true)
    expect(again.after).toEqual(first.after)
    expect(commitmentHistory(storage, item.id)).toHaveLength(2)
  })

  test("command results past retention are pruned; newer ones still replay", () => {
    const { storage, item } = setup()
    const input = { id: item.id, revision: 1, action: "update" as const, note: "N", evidence: "" }

    updateCommitment(storage, input, { ...actor, callId: "old" }, 2000)
    pruneCommitmentCommands(storage, 2000 + COMMAND_RETENTION_MS + 1)

    const rows = storage.sql
      .exec<{ command_key: string }>("SELECT command_key FROM commitment_commands")
      .toArray()

    expect(rows.every((row) => !row.command_key.includes("old"))).toBe(true)
  })

  test("unchanged observations stay quiet; needs-user and completion are material", () => {
    const { item } = setup()

    const input = {
      id: item.id,
      revision: 1,
      action: "update" as const,
      note: "Still waiting",
      evidence: "",
    }

    const unchanged = changeCommitment(item, input, "bot", 2000)
    const needs = changeCommitment(item, { ...input, waitingOn: "user" }, "bot", 2000)

    const resolved = changeCommitment(
      item,
      { ...input, action: "resolve", evidence: "Bank transaction #91" },
      "bot",
      2000,
    )

    expect(commitmentNoticeNeeded(item, unchanged)).toBe(false)
    expect(commitmentNoticeNeeded(item, needs)).toBe(true)
    expect(commitmentNoticeNeeded(item, resolved)).toBe(true)
    expect(() =>
      commitmentToolCommand("commitment_update", { ...input, action: "reopen" }),
    ).toThrow("Bots can only")
  })

  test("a failed outer transaction rolls back event and projection together", () => {
    const { storage, item } = setup()

    expect(() =>
      storage.transactionSync(() => {
        updateCommitment(
          storage,
          { id: item.id, revision: 1, action: "resolve", note: "Done", evidence: "" },
          null,
          2000,
        )

        throw new Error("outbox failed")
      }),
    ).toThrow("outbox failed")
    expect(getCommitment(storage, item.id)).toEqual(item)
    expect(commitmentHistory(storage, item.id)).toHaveLength(1)
  })

  test("an update without evidence keeps the evidence already recorded", () => {
    const { item } = setup()
    const withEvidence = { ...item, evidence: "Bank transaction #91" }

    const after = changeCommitment(
      withEvidence,
      { id: item.id, revision: 1, action: "update", note: "Still waiting", evidence: "" },
      "bot",
      2000,
    )

    expect(after.evidence).toBe("Bank transaction #91")
  })

  test("a replayed call id naming another commitment is rejected", () => {
    const { storage, item } = setup()

    const other = createCommitment(
      storage,
      { title: "Other", condition: "Done", waitingOn: "bot" },
      { ...actor, callId: "create-2" },
      1500,
    )

    const command = { ...actor, callId: "update" }

    updateCommitment(
      storage,
      { id: item.id, revision: 1, action: "update", note: "Waiting", evidence: "" },
      command,
      2000,
    )
    expect(() =>
      updateCommitment(
        storage,
        { id: other.id, revision: 1, action: "update", note: "Waiting", evidence: "" },
        command,
        3000,
      ),
    ).toThrow("different commitment")
  })

  test("unknown tool names throw instead of becoming a change", () => {
    expect(() => commitmentToolCommand("commitment_delete", {})).toThrow("Unknown commitment tool")
  })

  test("notice recheck follows state, not revision", () => {
    const { item } = setup()
    const waiting = { ...item, waitingOn: "user" as const, revision: 2 }

    expect(commitmentNoticeCurrent({ ...waiting, revision: 5 }, "needs-you")).toBe(true)
    expect(commitmentNoticeCurrent({ ...waiting, waitingOn: "bot" }, "needs-you")).toBe(false)
    expect(commitmentNoticeCurrent({ ...item, status: "resolved" }, "resolved")).toBe(true)
    expect(commitmentNoticeCurrent({ ...item, status: "open" }, "resolved")).toBe(false)
    expect(commitmentNoticeCurrent(null, "resolved")).toBe(false)
  })

  test("lists carry every open item and a bounded number of closed ones", () => {
    const { storage, item } = setup()

    for (let index = 0; index < RECENT_CLOSED_LIMIT + 5; index++) {
      const closed = createCommitment(
        storage,
        { title: `Closed ${index}`, condition: "Done", waitingOn: "bot" },
        { ...actor, callId: `create-${index}` },
        2000 + index,
      )

      updateCommitment(
        storage,
        { id: closed.id, revision: 1, action: "cancel", note: "Not needed", evidence: "" },
        null,
        3000 + index,
      )
    }

    const items = listCommitments(storage)

    expect(items.flatMap((entry) => (entry.status === "open" ? [entry.id] : []))).toEqual([item.id])
    expect(items).toHaveLength(RECENT_CLOSED_LIMIT + 1)
    expect(listCommitments(storage, { botId: 9 })).toHaveLength(0)
  })

  test("a bot command replayed after history trimmed it still returns its first result", () => {
    const { storage, item } = setup()
    let revision = 1

    for (let index = 0; index < HISTORY_LIMIT + 5; index++) {
      updateCommitment(
        storage,
        { id: item.id, revision, action: "update", note: `Check ${index}`, evidence: "" },
        null,
        2000 + index,
      )
      revision++
    }

    expect(
      storage.sql
        .exec("SELECT seq FROM commitment_events WHERE command_key = ?", "bot:1:2:3:create")
        .toArray(),
    ).toHaveLength(0)

    const replay = createCommitment(
      storage,
      { title: "Refund #482", condition: "Money received", waitingOn: "external" },
      actor,
      9000,
    )

    expect(replay).toEqual(item)
    expect(listCommitments(storage)).toHaveLength(1)
  })

  test("migrating keeps existing bot command keys replayable", () => {
    const { storage, close } = sqliteStorage()

    cleanup.push(close)

    // Every migration before `commitment_commands`, wherever later migrations put it.
    const before = USER_HUB_MIGRATIONS.findIndex((m) =>
      m.includes("CREATE TABLE commitment_commands"),
    )

    applyMigrations(storage, USER_HUB_MIGRATIONS.slice(0, before))
    const item = createCommitmentBeforeCommands(storage)

    applyMigrations(storage, USER_HUB_MIGRATIONS)
    expect(
      createCommitment(
        storage,
        { title: "Retry", condition: "ignored", waitingOn: "bot" },
        actor,
        2000,
      ),
    ).toEqual(item)
  })

  test("unreadable rows are skipped, history is capped and records changed fields", () => {
    const { storage, item } = setup()
    let revision = 1

    for (let index = 0; index < HISTORY_LIMIT + 5; index++) {
      updateCommitment(
        storage,
        { id: item.id, revision, action: "update", note: `Check ${index}`, evidence: "" },
        null,
        2000 + index,
      )
      revision++
    }

    const history = commitmentHistory(storage, item.id)

    expect(history).toHaveLength(HISTORY_LIMIT)
    expect(history[0]?.changes).toEqual(["note"])
    expect(
      storage.sql
        .exec("SELECT seq FROM commitment_events WHERE commitment_id = ?", item.id)
        .toArray(),
    ).toHaveLength(HISTORY_LIMIT)
    storage.sql.exec("UPDATE commitments SET snapshot = '{broken' WHERE id = ?", item.id)

    const logged = spyOn(console, "error").mockImplementation(() => {})

    try {
      expect(listCommitments(storage)).toHaveLength(0)
      expect(logged).toHaveBeenCalledWith(expect.stringContaining(`Commitment ${item.id}`))
    } finally {
      logged.mockRestore()
    }
  })

  test("existing snapshots backfill status and waiting-on columns", () => {
    const { storage, close } = sqliteStorage()

    cleanup.push(close)

    // Every migration before the status column, wherever later migrations put it.
    const before = USER_HUB_MIGRATIONS.findIndex((m) =>
      m.includes("ALTER TABLE commitments ADD COLUMN status"),
    )

    applyMigrations(storage, USER_HUB_MIGRATIONS.slice(0, before))

    const snapshot = {
      id: "6f1c1f9e-4a8e-4bde-9c1d-0d2d3f4a5b6c",
      botId: 1,
      threadId: 2,
      title: "Refund",
      condition: "Money received",
      status: "resolved",
      waitingOn: "user",
      note: "Done",
      evidence: "Bank #91",
      revision: 3,
      createdAt: 1,
      updatedAt: 2,
    }

    storage.sql.exec(
      "INSERT INTO commitments (id, bot_id, updated_at, snapshot) VALUES (?, 1, 2, ?)",
      snapshot.id,
      JSON.stringify(snapshot),
    )
    applyMigrations(storage, USER_HUB_MIGRATIONS)
    expect(storage.sql.exec("SELECT status, waiting_on FROM commitments").toArray()).toEqual([
      { status: "resolved", waiting_on: "user" },
    ])
    expect(listCommitments(storage)).toHaveLength(1)
  })
})
