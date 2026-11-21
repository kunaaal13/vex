import { afterEach, expect, test } from "bun:test"

import { errorMessage } from "@vex/core/utils/errors"
import { eventsAfter } from "@vex/server/chat/history-store"
import { createThread, endTurn, startTurn } from "@vex/server/chat/thread-store"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { testBotHost } from "../test-host"
import type { TurnTools } from "../types"
import { drainQueue, steerIntoTurn } from "./queue-admission"
import { steerQueue } from "./queue-state"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A fresh SQLite database, closed after the test. */
function storage() {
  const { storage: database, close } = sqliteStorage()

  cleanup.push(close)

  return database
}

/** A chat with a CLI turn running and one queued message; the CLI answers each steer by hand. */
function setup() {
  const steers: ((outcome: string) => void)[] = []
  const sandbox = {
    steerTurn: () => new Promise<string>((resolve) => steers.push(resolve)),
  }
  const fixture = testBotHost(storage(), { env: { SANDBOX: { getByName: () => sandbox } } })

  const { host } = fixture

  host.drainQueue = (threadId) => drainQueue(host, threadId)

  const threadId = createThread(host.storage, 100)
  const turnId = startTurn(host.storage, threadId, 100)

  // SAFETY: steering reads only these fields of the running turn.
  const turn = {
    threadId,
    turnId,
    botId: 1,
    userId: "user-1",
    cli: "sandbox" as const,
    lastActivity: 0,
  } as TurnTools

  host.state.running.set(turnId, turn)
  host.sql`INSERT INTO queued (thread_id, text, client_id, position, created_at, origin)
    VALUES (${threadId}, 'also check the logs', 'c-2', 1, 100, 'user')`

  const [item] = host.sql<{ id: number }>`SELECT id FROM queued`

  if (!item) throw new Error("No queued message")

  const queued = () =>
    host.sql<{ id: number; steer_held: number }>`SELECT id, steer_held FROM queued`
  const steered = () =>
    eventsAfter(host.storage, threadId, 0).filter((record) => record.event.type === "user_msg")
  const steer = () =>
    steerQueue(
      host,
      { threadId, id: item.id },
      {
        inject: (thread, id, original) => steerIntoTurn(host, thread, id, original),
        stop: async () => {},
      },
    )

  return { host, threadId, turnId, id: item.id, steers, queued, steered, steer }
}

test("a steer durably holds its message first and records confirmed injection once", async () => {
  const { id, steers, queued, steered, steer } = setup()
  const first = steer()

  expect(queued()).toEqual([{ id, steer_held: 1 }])
  expect(await steer().catch((cause: unknown) => errorMessage(cause, ""))).toContain("waiting")

  steers[0]?.("injected")
  await first

  expect(queued()).toEqual([])
  expect(steers.length).toBe(1)
  expect(steered().map((record) => record.event)).toEqual([
    { type: "user_msg", text: "also check the logs", clientId: "c-2", origin: "user" },
  ])
})

test("the CLI's explicit refusal releases the message for normal drain", async () => {
  const { id, steers, queued, steered, steer } = setup()
  const steering = steer()

  steers[0]?.("unsupported")
  await steering

  expect(queued()).toEqual([{ id, steer_held: 0 }])
  expect(steered()).toEqual([])
})

test("a lost steer receipt cannot pass the durable drain guard", async () => {
  const { host, threadId, turnId, id, steers, queued, steered, steer } = setup()
  const steering = steer()

  endTurn(host.storage, turnId, "done", 150)
  steers[0]?.("failed")

  expect(await steering.catch((cause: unknown) => errorMessage(cause, ""))).toContain(
    "may already have this message",
  )
  await drainQueue(host, threadId)
  expect(queued()).toEqual([{ id, steer_held: 1 }])
  expect(steered()).toEqual([])
})

test("draining admits the next message and returns without waiting for its turn", async () => {
  const finished = Promise.withResolvers<void>()
  const ran: number[] = []
  const fixture = testBotHost(storage(), {
    runTurn: (_threadId, turnId) => {
      ran.push(turnId)

      return finished.promise
    },
  })

  const { host, deferred } = fixture
  const threadId = createThread(host.storage, 100)

  host.sql`INSERT INTO queued (thread_id, text, client_id, position, created_at, origin)
    VALUES (${threadId}, 'next', 'link:1', 1, 100, 'external')`

  await drainQueue(host, threadId)

  expect(ran.length).toBe(1)
  expect(deferred.length).toBe(1)
  expect(eventsAfter(host.storage, threadId, 0)[0]?.event).toMatchObject({
    type: "user_msg",
    origin: "external",
  })
  finished.resolve()
})
