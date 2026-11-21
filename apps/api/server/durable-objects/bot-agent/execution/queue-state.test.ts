import { afterEach, expect, test } from "bun:test"

import { errorMessage } from "@vex/core/shared/errors"
import { createThread, endTurn, openTurnOf, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { type BotHost, initialState } from "../host"
import {
  listQueue,
  pauseAndStopQueue,
  publishQueue,
  queueHasHeldSteer,
  removeQueueItem,
  resumeQueue,
  steerQueue,
  stopDisplayedQueueTurn,
} from "./queue-state"
import { finalizeTurn } from "./turn-finalization"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function fixture() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)
  const threadId = createThread(storage, 0)
  const turnId = startTurn(storage, threadId, 1)
  const state = initialState()
  const broadcasts: string[] = []
  const sql: BotHost["sql"] = <T>(
    parts: TemplateStringsArray,
    ...values: (string | number | boolean | null)[]
  ): T[] => {
    // SAFETY: mirrors Agent.sql's caller-supplied row contract over real SQLite.
    return storage.sql.exec(parts.join("?"), ...values).toArray() as T[]
  }
  let drained = false
  const host = {
    name: "user:1",
    env: {},
    storage,
    state,
    sql,
    waitUntil: () => {},
    broadcast: (message: string) => {
      broadcasts.push(message)
    },
    drainQueue: async () => {
      expect(openTurnOf(storage, threadId)).toBeNull()
      expect(state.pendingClosures.has(threadId)).toBe(false)
      drained = true
    },
  }

  storage.sql.exec(
    "INSERT INTO queued (thread_id, text, client_id, position, created_at) VALUES (?, 'next', 'next', 1, 2)",
    threadId,
  )

  return { host, threadId, turnId, broadcasts, drained: () => drained }
}

test("stop pauses the queue and still stops the turn if notification fails", async () => {
  const { host, threadId } = fixture()
  const stopped: number[] = []

  host.broadcast = () => {
    throw new Error("notification unavailable")
  }

  await pauseAndStopQueue(host, { threadId }, async (id) => {
    expect(listQueue(host, { threadId }).paused).toBe(true)
    stopped.push(id)
  })
  expect(stopped).toEqual([threadId])
})

test("resume still drains an idle queue if notification fails", async () => {
  const { host, threadId, turnId, drained } = fixture()

  endTurn(host.storage, turnId, "done", 3)
  host.state.pausedQueues.add(threadId)
  host.broadcast = () => {
    throw new Error("notification unavailable")
  }

  await resumeQueue(host, { threadId })
  expect(listQueue(host, { threadId }).paused).toBe(false)
  expect(drained()).toBe(true)
})

test("stop still reports an execution failure and leaves waiting messages paused", async () => {
  const { host, threadId } = fixture()

  const failure = await pauseAndStopQueue(host, { threadId }, async () => {
    throw new Error("execution unavailable")
  }).catch((error: unknown) => error)

  expect(failure).toEqual(new Error("execution unavailable"))
  expect(listQueue(host, { threadId }).paused).toBe(true)
})

test("a delayed Stop does not pause or cancel the next turn", async () => {
  const { host, threadId, turnId, broadcasts } = fixture()
  const stopped: number[] = []
  const stop = async (id: number) => {
    stopped.push(id)
  }

  endTurn(host.storage, turnId, "done", 3)
  const nextTurnId = startTurn(host.storage, threadId, 4)
  const stale = await stopDisplayedQueueTurn(host, { threadId, turnId }, stop)

  expect(stale).toBe(false)
  expect(stopped).toEqual([])
  expect(broadcasts).toEqual([])
  expect(listQueue(host, { threadId }).paused).toBe(false)
  expect(openTurnOf(host.storage, threadId)?.id).toBe(nextTurnId)

  const accepted = await stopDisplayedQueueTurn(host, { threadId, turnId: nextTurnId }, stop)

  expect(accepted).toBe(true)
  expect(stopped).toEqual([threadId])
  expect(listQueue(host, { threadId }).paused).toBe(true)
})

test("a pending durable closure is not accepted as an active turn to stop", async () => {
  const { host, threadId, turnId, broadcasts } = fixture()

  host.state.pendingClosures.set(threadId, { turnId, outcome: "error", endedAt: 3 })

  const accepted = await stopDisplayedQueueTurn(host, { threadId, turnId }, async () => {
    throw new Error("an ended turn should not be stopped")
  })

  expect(accepted).toBe(false)
  expect(host.state.pausedQueues.has(threadId)).toBe(false)
  expect(broadcasts).toEqual([])
})

test("explicit resume retries only failed durable closure, preserving outcome and timestamp", async () => {
  const { host, threadId, turnId, drained, broadcasts } = fixture()
  let settled = 0
  let released = false

  host.storage.sql.exec(
    "CREATE TRIGGER reject_close BEFORE UPDATE OF ended_at ON turns BEGIN SELECT RAISE(FAIL, 'close unavailable'); END",
  )
  expect(() =>
    finalizeTurn("done", false, {
      settleMemory: () => {
        settled++
      },
      reviewMemory: () => {},
      pause: () => {
        host.state.pausedQueues.add(threadId)
      },
      reportFailure: () => {},
      publishPaused: () => publishQueue(host, threadId),
      release: () => {
        released = true
      },
      end: (outcome) => endTurn(host.storage, turnId, outcome, 123),
      retainClosure: (outcome) => {
        host.state.pendingClosures.set(threadId, { turnId, outcome, endedAt: 123 })
      },
    }),
  ).toThrow("close unavailable")
  expect({ paused: listQueue(host, { threadId }).paused, released }).toEqual({
    paused: true,
    released: true,
  })
  expect(broadcasts.map((message) => JSON.parse(message).paused)).toEqual([true])
  expect(broadcasts.join(" ")).not.toContain("close unavailable")
  host.storage.sql.exec("DROP TRIGGER reject_close")
  await resumeQueue(host, { threadId })
  expect({
    settled,
    drained: drained(),
    receipt: host.state.pendingClosures.has(threadId),
  }).toEqual({ settled: 1, drained: true, receipt: false })
  expect(
    host.storage.sql.exec("SELECT ended_at, outcome FROM turns WHERE id = ?", turnId).one(),
  ).toEqual({ ended_at: 123, outcome: "done" })
})

test("failed explicit resume retains its authoritative hold and does not drain", async () => {
  const { host, threadId, turnId, drained, broadcasts } = fixture()
  const receipt = { turnId, outcome: "error" as const, endedAt: 456 }

  host.state.pendingClosures.set(threadId, receipt)
  // Even a separate caller clearing ordinary pause cannot release this hold.
  host.state.pausedQueues.clear()
  host.storage.sql.exec(
    "CREATE TRIGGER reject_close BEFORE UPDATE OF ended_at ON turns BEGIN SELECT RAISE(FAIL, 'still unavailable'); END",
  )
  const failure = await resumeQueue(host, { threadId }).then(
    () => null,
    (error: unknown) => error,
  )

  expect(failure).toBeInstanceOf(Error)
  expect({
    receipt: host.state.pendingClosures.get(threadId),
    drained: drained(),
    paused: listQueue(host, { threadId }).paused,
    broadcasts,
  }).toEqual({ receipt, drained: false, paused: true, broadcasts: [] })
  expect(openTurnOf(host.storage, threadId)?.id).toBe(turnId)
})

test("a completed write followed by failure is safe to resume without rewriting completion", async () => {
  const { host, threadId, turnId, drained } = fixture()

  expect(() =>
    finalizeTurn("error", false, {
      settleMemory: () => {},
      reviewMemory: () => {},
      reportFailure: () => {},
      pause: () => {
        host.state.pausedQueues.add(threadId)
      },
      release: () => {},
      publishPaused: () => {},
      end: (outcome) => {
        endTurn(host.storage, turnId, outcome, 789)

        throw new Error("write acknowledgment failed")
      },
      retainClosure: (outcome) => {
        host.state.pendingClosures.set(threadId, { turnId, outcome, endedAt: 789 })
      },
    }),
  ).toThrow("write acknowledgment failed")
  expect(openTurnOf(host.storage, threadId)).toBeNull()
  expect(listQueue(host, { threadId }).paused).toBe(true)
  await resumeQueue(host, { threadId })
  await resumeQueue(host, { threadId })
  expect(drained()).toBe(true)
  expect(
    host.storage.sql.exec("SELECT ended_at, outcome FROM turns WHERE id = ?", turnId).one(),
  ).toEqual({ ended_at: 789, outcome: "error" })
})

test("resume without a receipt never closes a turn still in async admission", async () => {
  const { host, threadId, turnId } = fixture()

  expect(host.state.running.size).toBe(0)
  host.drainQueue = async () => {
    expect(openTurnOf(host.storage, threadId)?.id).toBe(turnId)
  }

  await resumeQueue(host, { threadId })
  expect(openTurnOf(host.storage, threadId)?.id).toBe(turnId)
})

test("receipt recovery never closes a newer open turn", async () => {
  const { host, threadId, turnId } = fixture()

  endTurn(host.storage, turnId, "done", 100)
  const newer = startTurn(host.storage, threadId, 200)

  host.state.pendingClosures.set(threadId, { turnId, outcome: "error", endedAt: 300 })
  host.drainQueue = async () => {
    expect(openTurnOf(host.storage, threadId)?.id).toBe(newer)
  }

  await resumeQueue(host, { threadId })
  expect(openTurnOf(host.storage, threadId)?.id).toBe(newer)
  expect(
    host.storage.sql.exec("SELECT ended_at, outcome FROM turns WHERE id = ?", turnId).one(),
  ).toEqual({ ended_at: 100, outcome: "done" })
})

test("a stale steer leaves the current turn and the rest of the queue alone", async () => {
  const { host, threadId, turnId, broadcasts } = fixture()

  let stopped = false

  host.state.pausedQueues.add(threadId)

  const before = listQueue(host, { threadId })
  const [remaining] = before.items

  if (!remaining) throw new Error("Expected a queued item")

  await steerQueue(
    host,
    { threadId, id: remaining.id + 1 },
    {
      inject: async () => "not_admitted",
      stop: async () => {
        stopped = true
      },
    },
  )

  expect(listQueue(host, { threadId })).toEqual(before)
  expect(openTurnOf(host.storage, threadId)?.id).toBe(turnId)
  expect(stopped).toBe(false)
  expect(broadcasts).toHaveLength(0)
})

test.each([false, true])(
  "steer fallback stops the running turn even if notification fails: %s",
  async (notificationFails) => {
    const { host, threadId } = fixture()
    const stopRequests: number[] = []

    host.state.pausedQueues.add(threadId)

    if (notificationFails) {
      host.broadcast = () => {
        throw new Error("notification unavailable")
      }
    }

    const [item] = listQueue(host, { threadId }).items

    if (!item) throw new Error("Expected a queued item")

    await steerQueue(
      host,
      { threadId, id: item.id },
      {
        inject: async () => "not_admitted",
        stop: async (id) => {
          stopRequests.push(id)
        },
      },
    )

    expect(listQueue(host, { threadId }).paused).toBe(false)
    expect(stopRequests).toEqual([threadId])
  },
)

function rejectedMessage(result: Promise<unknown>) {
  return result.catch((cause: unknown) => errorMessage(cause, "Unexpected error"))
}

test("an unconfirmed steer survives restart and cannot be steered or drained", async () => {
  const { host, threadId, turnId, drained } = fixture()
  const [item] = listQueue(host, { threadId }).items

  if (!item) throw new Error("Expected a queued item")

  const receipt = Promise.withResolvers<"unconfirmed">()
  let attempts = 0
  const execution = {
    inject: async (_thread: number, _item: number, original: number) => {
      expect(original).toBe(turnId)
      attempts++

      return receipt.promise
    },
    stop: async () => {
      throw new Error("The uncertain steer must not stop anything")
    },
  }
  const pending = steerQueue(host, { threadId, id: item.id }, execution)

  endTurn(host.storage, turnId, "done", 100)
  expect(queueHasHeldSteer(host, threadId)).toBe(true)
  expect(await rejectedMessage(steerQueue(host, { threadId, id: item.id }, execution))).toContain(
    "waiting",
  )
  expect(await rejectedMessage(resumeQueue(host, { threadId }))).toContain("waiting")
  expect(() => removeQueueItem(host, { threadId, id: item.id }, true)).toThrow("waiting")

  receipt.resolve("unconfirmed")
  expect(await rejectedMessage(pending)).toContain("may already have this message")
  expect(drained()).toBe(false)
  expect(attempts).toBe(1)

  const restarted = { ...host, state: initialState() }

  expect(listQueue(restarted, { threadId })).toEqual({
    items: [{ ...item, heldBySteer: true }],
    paused: true,
  })
  expect(await rejectedMessage(resumeQueue(restarted, { threadId }))).toContain(
    "may already have this message",
  )
  expect(
    await rejectedMessage(steerQueue(restarted, { threadId, id: item.id }, execution)),
  ).toContain("may already have this message")
  expect(drained()).toBe(false)
  expect(() => removeQueueItem(restarted, { threadId, id: item.id }, false)).toThrow("changed")
  restarted.sql`INSERT INTO queued (thread_id, text, client_id, position, created_at)
    VALUES (${threadId}, 'later', 'later', 5, 102)`
  removeQueueItem(restarted, { threadId, id: item.id }, true)
  expect(queueHasHeldSteer(restarted, threadId)).toBe(false)
  expect(listQueue(restarted, { threadId }).paused).toBe(true)
  expect(listQueue(restarted, { threadId }).items.map(({ text }) => text)).toEqual(["later"])
  await resumeQueue(restarted, { threadId })
  expect(drained()).toBe(true)
})

test("definitive steer refusal never stops a successor turn", async () => {
  const { host, threadId, turnId, drained } = fixture()
  const [item] = listQueue(host, { threadId }).items

  if (!item) throw new Error("Expected a queued item")

  const receipt = Promise.withResolvers<"not_admitted">()
  let stopped = false
  const pending = steerQueue(
    host,
    { threadId, id: item.id },
    {
      inject: async () => receipt.promise,
      stop: async () => {
        stopped = true
      },
    },
  )

  endTurn(host.storage, turnId, "done", 100)
  const successor = startTurn(host.storage, threadId, 101)

  receipt.resolve("not_admitted")
  await pending

  expect(stopped).toBe(false)
  expect(drained()).toBe(false)
  expect(queueHasHeldSteer(host, threadId)).toBe(false)
  expect(openTurnOf(host.storage, threadId)?.id).toBe(successor)
  expect(listQueue(host, { threadId }).items).toEqual([item])
})
