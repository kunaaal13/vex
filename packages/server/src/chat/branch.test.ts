import { afterEach, describe, expect, test } from "bun:test"

import {
  appendEvent,
  branchForRequest,
  branchThread,
  createChatBranch,
} from "@vex/server/chat/event-store"
import { threadMessages } from "@vex/server/chat/history-store"
import {
  archiveThread,
  createThread,
  endTurn,
  listThreads,
  startTurn,
} from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import {
  bindChatProject,
  bindChatRunner,
  chatProjectOf,
  chatRunnerOf,
} from "@vex/server/projects/chat-project-store"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const PROJECT = {
  projectId: 4,
  environment: "worktree",
  worktreePath: "/fixture/project/.vex/worktrees/chat",
  branch: "vex/chat",
} as const
const RUNNER = { kind: "runner", runnerId: "fixture-runner" } as const

/** A chat of two finished turns: a question with an answered card, then a follow-up. */
function setup(withWorkspace = false) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 0, "Trip")
  const turns: number[] = []

  if (withWorkspace) {
    bindChatProject(storage, threadId, PROJECT)
    bindChatRunner(storage, threadId, RUNNER, false)
  }

  for (const [index, text] of ["Plan Goa", "Now Kerala"].entries()) {
    const turnId = startTurn(storage, threadId, index * 10)
    const at = index * 10 + 1

    turns.push(turnId)
    appendEvent(storage, {
      threadId,
      turnId,
      at,
      event: { type: "user_msg", text, clientId: `c${index}` },
    })
    appendEvent(storage, {
      threadId,
      turnId,
      at,
      event: { type: "approval", cardId: `card${index}`, action: "web_fetch", detail: "x" },
    })
    appendEvent(storage, {
      threadId,
      turnId,
      at,
      event: { type: "answer", cardId: `card${index}`, decision: "allow" },
    })
    appendEvent(storage, { threadId, turnId, at, event: { type: "text", delta: `Reply ${index}` } })
    appendEvent(storage, { threadId, turnId, at, event: { type: "done" } })
    endTurn(storage, turnId, "done", index * 10 + 5)
  }

  return { storage, threadId, turns }
}

function branchCounts(storage: DurableObjectStorage) {
  return storage.sql
    .exec(`SELECT (SELECT COUNT(*) FROM threads) AS threads,
      (SELECT COUNT(*) FROM turns) AS turns, (SELECT COUNT(*) FROM events) AS events,
      (SELECT COUNT(*) FROM messages) AS messages, (SELECT COUNT(*) FROM branches) AS branches`)
    .one()
}

describe("branching a chat", () => {
  test("copies turns up to the chosen one, without cards, under fresh client ids", () => {
    const { storage, threadId, turns } = setup()

    const branch = branchThread(storage, {
      threadId,
      throughTurnId: turns[0] ?? 0,
      title: "Trip (branch)",
      now: 100,
    })

    expect(threadMessages(storage, branch.threadId).map((message) => message.text)).toEqual([
      "Plan Goa",
      "Reply 0",
    ])
    expect(branch.records.some((record) => record.event.type === "approval")).toBe(false)
    expect(storage.sql.exec("SELECT COUNT(*) AS n FROM cards").one().n).toBe(2)
    expect(threadMessages(storage, threadId)).toHaveLength(4)
  })

  test("a cut must be an exact finished turn of the source chat", () => {
    const { storage, threadId } = setup()
    const otherThread = createThread(storage, 25, "Other chat")
    const otherTurn = startTurn(storage, otherThread, 26)

    endTurn(storage, otherTurn, "done", 27)

    const unfinished = startTurn(storage, threadId, 30)
    const before = branchCounts(storage)

    for (const throughTurnId of [otherTurn, unfinished + 1, unfinished]) {
      expect(
        createChatBranch(storage, {
          threadId,
          throughTurnId,
          requestId: "fixture-invalid-cut",
          title: "Trip (branch)",
          now: 100,
        }),
      ).toBeNull()
      expect(branchCounts(storage)).toEqual(before)
    }
  })

  test("a branch receipt replays only its exact source chat and turn", () => {
    const { storage, threadId, turns } = setup()
    const otherThread = createThread(storage, 25, "Other chat")
    const input = {
      threadId,
      throughTurnId: turns[0] ?? 0,
      requestId: "fixture-branch-replay",
      title: "Trip (branch)",
      now: 100,
    }

    expect(branchForRequest(storage, input)).toBeNull()

    const branchId = createChatBranch(storage, input)

    if (branchId === null) throw new Error("The branch was not created")

    const before = branchCounts(storage)
    const timeline = threadMessages(storage, branchId)

    expect(branchForRequest(storage, input)).toBe(branchId)
    expect(branchForRequest(storage, { ...input, threadId: otherThread })).toBe("conflict")
    expect(branchForRequest(storage, { ...input, throughTurnId: turns[1] ?? 0 })).toBe("conflict")
    expect(branchCounts(storage)).toEqual(before)
    expect(threadMessages(storage, branchId)).toEqual(timeline)

    archiveThread(storage, branchId)

    expect(branchForRequest(storage, input)).toBe(branchId)
    expect(listThreads(storage).some(({ id }) => id === branchId)).toBe(false)
    expect(branchCounts(storage)).toEqual(before)
  })

  test.each([
    { step: "receipt", trigger: "BEFORE INSERT ON branches" },
    { step: "workspace binding", trigger: "BEFORE UPDATE OF runs_on ON threads" },
  ])("a failed $step leaves no partial branch and the request can retry", ({ trigger }) => {
    const { storage, threadId, turns } = setup(true)
    const input = {
      threadId,
      throughTurnId: turns[0] ?? 0,
      requestId: "fixture-branch-retry",
      title: "Trip (branch)",
      now: 100,
    }
    const before = branchCounts(storage)

    storage.sql.exec(`CREATE TRIGGER fail_branch ${trigger}
      BEGIN SELECT RAISE(ABORT, 'Fixture branch write failed'); END`)

    expect(() => createChatBranch(storage, input)).toThrow("Fixture branch write failed")
    expect(branchCounts(storage)).toEqual(before)

    storage.sql.exec("DROP TRIGGER fail_branch")
    const branchId = createChatBranch(storage, input)

    if (branchId === null) throw new Error("The retry did not create a branch")

    const receipt = storage.sql
      .exec("SELECT * FROM branches WHERE request_id = ?", input.requestId)
      .one()

    expect(receipt).toEqual({
      request_id: input.requestId,
      thread_id: branchId,
      source_thread_id: threadId,
      through_turn_id: input.throughTurnId,
      created_at: input.now,
    })
    expect(threadMessages(storage, branchId).map(({ text }) => text)).toEqual([
      "Plan Goa",
      "Reply 0",
    ])
    expect(chatProjectOf(storage, branchId)).toEqual(PROJECT)
    expect(chatRunnerOf(storage, branchId)).toEqual(RUNNER)
  })
})
