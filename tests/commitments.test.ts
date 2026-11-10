import { afterEach, describe, expect, test } from "bun:test"

import { changeCommitment, commitmentNoticeNeeded } from "../packages/commitments/src/lifecycle"
import {
  commitmentHistory,
  createCommitment,
  getCommitment,
  listCommitments,
  updateCommitment,
} from "../packages/commitments/src/store"
import { commitmentToolCommand } from "../packages/commitments/src/tools"
import { applyMigrations } from "../packages/database/src/durable-migrations"
import { USER_HUB_MIGRATIONS } from "../packages/database/src/user-hub"
import type { CommitmentActor } from "../packages/protocol/src/commitments"
import { sqliteStorage } from "./sqlite-storage"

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
})
