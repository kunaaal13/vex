import { afterEach, expect, mock, test } from "bun:test"

import type { BotAnswerInput } from "@vex/core/chat/delegation-schema"
import { errorMessage } from "@vex/core/utils/errors"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { type BotHost, initialState } from "../host"
import type { BackgroundTurn } from "../types"

// Attachment resolution is unrelated to the pause/scheduler seams below and imports Workers-only
// modules. Use the same async shape without starting any attachment service.
let prepareAttachments: (() => Promise<readonly []>) | undefined

await mock.module("../conversation/chats", () => ({
  storedAttachments: async () => prepareAttachments?.() ?? [],
}))
await mock.module("agents", () => ({
  getAgentByName: async (namespace: { get(name: string): unknown }, name: string) =>
    namespace.get(name),
}))
const { botAnswer, botRequest, deliverAnswer, runBotRequest } = await import("./delegation")

const request = { from: { id: 1, name: "Sender" }, taskId: "test-task", text: "fixture", hops: 0 }
const id = "1:test-task"
const cleanup: (() => void)[] = []

afterEach(() => {
  prepareAttachments = undefined

  for (const close of cleanup.splice(0)) close()
})

function stub(methods: (name: string) => object) {
  return {
    idFromName: (name: string) => name,
    get: (name: string) => ({ ...methods(name), __unsafe_ensureInitialized: async () => {} }),
  }
}

function fixture(
  paused: () => Promise<boolean>,
  receive?: (name: string, answer: BotAnswerInput) => Promise<void>,
) {
  const { storage, close } = sqliteStorage()
  const schedules: string[] = []
  const answers: string[] = []
  const turns: string[] = []
  const deferred: Promise<unknown>[] = []
  const started = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<BackgroundTurn>()
  const host: BotHost = {
    name: "fixture:2",
    // SAFETY: synthetic DO namespaces supply only the RPCs this test calls; no files or network.
    env: {
      USER_HUB: stub(() => ({
        getBot: async () => ({ paused: await paused() }),
        hasBot: async () => true,
      })),
      BOT_AGENT: stub((name) => ({
        botAnswer: async (answer: BotAnswerInput) => {
          await receive?.(name, answer)
          answers.push(answer.outcome)
        },
      })),
    } as unknown as Env,
    storage,
    state: initialState(),
    sql: <Row>(parts: TemplateStringsArray, ...values: (SqlStorageValue | boolean)[]): Row[] =>
      storage.sql
        .exec<Row & Record<string, SqlStorageValue>>(
          parts.join("?"),
          ...values.map((v) => (typeof v === "boolean" ? Number(v) : v)),
        )
        .toArray(),
    broadcast: () => {},
    schedule: async (_when, callback) => {
      schedules.push(callback)
    },
    getConnections: () => {
      throw new Error("Unexpected connections")
    },
    waitUntil: (promise) => {
      deferred.push(promise)
    },
    runTurn: async () => {
      throw new Error("Unexpected foreground turn")
    },
    drainQueue: async () => {},
    backgroundTurn: async (input) => {
      turns.push(input.clientId)
      started.resolve()

      return finished.promise
    },
  }

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  return { host, schedules, answers, turns, started, finished, deferred }
}

test("duplicate bot request callbacks admit and settle only one background turn", async () => {
  const checks = [Promise.withResolvers<readonly []>(), Promise.withResolvers<readonly []>()]
  const bothPreparing = Promise.withResolvers<void>()
  let count = 0

  prepareAttachments = () => {
    const check = checks[count++]

    if (count === 2) bothPreparing.resolve()

    if (!check) throw new Error("Unexpected attachment check")

    return check.promise
  }

  const { host, answers, turns, started, finished, deferred } = fixture(async () => false)

  await botRequest(host, request)
  const first = runBotRequest(host, { id })
  const second = runBotRequest(host, { id })

  await bothPreparing.promise
  checks[0]?.resolve([])
  await started.promise
  checks[1]?.resolve([])
  await second
  expect(turns).toEqual([`botreq:${id}`])
  expect(answers).toEqual([])

  finished.resolve({ status: "stop_unconfirmed", reply: "test interruption" })
  await first
  await Promise.all(deferred)
  await runBotRequest(host, { id })
  expect(answers).toEqual(["blocked"])
})

test("a duplicate receipt can reschedule a waiting request after a schedule failure", async () => {
  const { host, schedules } = fixture(async () => true)
  const schedule = host.schedule.bind(host)

  host.schedule = async () => {
    throw new Error("fixture schedule failed")
  }

  const failure = await botRequest(host, request).catch((cause: unknown) => errorMessage(cause, ""))

  expect(failure).toBe("fixture schedule failed")
  expect(host.storage.sql.exec("SELECT status FROM bot_requests").one()).toEqual({
    status: "waiting",
  })

  host.schedule = schedule
  await botRequest(host, request)
  expect(schedules).toEqual(["runBotRequest"])
  expect(host.storage.sql.exec("SELECT COUNT(*) AS count FROM bot_requests").one()).toEqual({
    count: 1,
  })
})

test("terminal answer retries the same request after a transport failure or lost receipt", async () => {
  const attempts: { name: string; answer: BotAnswerInput }[] = []
  const requester = fixture(async () => false)

  requester.host.storage.sql.exec(
    `INSERT INTO delegations (task_id, thread_id, turn_id, to_bot_id, to_name, hops, background, created_at)
     VALUES (?, 1, 1, 2, 'Answerer', 0, 0, 1)`,
    request.taskId,
  )
  const { host, turns } = fixture(
    async () => true,
    async (name, answer) => {
      attempts.push({ name, answer })

      if (attempts.length === 1) throw new Error("fixture connection failed before receipt")

      await botAnswer(requester.host, answer)

      if (attempts.length === 2) throw new Error("fixture receipt lost after commit")
    },
  )

  await botRequest(host, request)
  await runBotRequest(host, { id })
  expect(host.storage.sql.exec("SELECT status, answer_attempts FROM bot_requests").one()).toEqual({
    status: "done",
    answer_attempts: 1,
  })
  expect(attempts).toHaveLength(1)

  for (let count = 2; count <= 3; count++) {
    // Advance the row's retry time rather than touching the clock or sleeping in an offline test.
    host.storage.sql.exec("UPDATE bot_requests SET answer_due_at = 0")
    await deliverAnswer(host, { id })
    expect(attempts).toHaveLength(count)
  }

  await runBotRequest(host, { id })
  expect(turns).toEqual([])
  expect(attempts).toHaveLength(3)
  expect(attempts[0]?.name).toBe("fixture:1")
  expect(attempts[0]?.answer).toMatchObject({
    taskId: request.taskId,
    fromBotId: 2,
    outcome: "blocked",
  })
  expect(attempts.every((attempt) => JSON.stringify(attempt) === JSON.stringify(attempts[0]))).toBe(
    true,
  )
  expect(requester.schedules).toEqual(["relayDelegations"])
  expect(requester.host.storage.sql.exec("SELECT status FROM delegations").one()).toEqual({
    status: "blocked",
  })
  expect(host.storage.sql.exec("SELECT status, answer FROM bot_requests").one()).toEqual({
    status: "done",
    answer: null,
  })
})
