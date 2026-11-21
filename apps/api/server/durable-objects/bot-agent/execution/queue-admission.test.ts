import { afterEach, expect, test } from "bun:test"

import { eventsAfter } from "@vex/server/chat/history-store"
import { createThread, startTurn } from "@vex/server/chat/thread-store"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { testBotHost } from "../test-host"
import type { TurnTools } from "../types"
import { drainQueue, steerIntoTurn } from "./queue-admission"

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

  const queued = () => host.sql<{ id: number; position: number }>`SELECT id, position FROM queued`
  const steered = () =>
    eventsAfter(host.storage, threadId, 0).filter((record) => record.event.type === "user_msg")

  return { host, threadId, id: item.id, steers, queued, steered }
}

test("a steer claims its message first, so a second steer cannot deliver it again", async () => {
  const { host, threadId, id, steers, queued, steered } = setup()

  const first = steerIntoTurn(host, threadId, id)

  expect(queued()).toEqual([])

  expect(await steerIntoTurn(host, threadId, id)).toBe(false)

  steers[0]?.("injected")

  expect(await first).toBe(true)
  expect(steers.length).toBe(1)
  expect(steered().map((record) => record.event)).toEqual([
    { type: "user_msg", text: "also check the logs", clientId: "c-2", origin: "user" },
  ])
})

test("a message the CLI did not take goes back where it was", async () => {
  const { host, threadId, id, steers, queued, steered } = setup()

  const steering = steerIntoTurn(host, threadId, id)

  steers[0]?.("unsupported")

  expect(await steering).toBe(false)
  expect(queued()).toEqual([{ id, position: 1 }])
  expect(steered()).toEqual([])
})

test("a failed steer call puts the message back and reports the failure", async () => {
  const { host, threadId, id, queued } = setup()
  const failing = { steerTurn: async () => Promise.reject(new Error("sandbox restarted")) }

  // The sandbox restarts between the claim and the steer.
  Object.assign(host.env, { SANDBOX: { getByName: () => failing } })

  expect(await steerIntoTurn(host, threadId, id).catch(() => "failed")).toBe("failed")
  expect(queued()).toEqual([{ id, position: 1 }])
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
