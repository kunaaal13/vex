import { afterEach, expect, test } from "bun:test"

import { DELEGATION_DEADLINE_MS } from "@vex/core/tools/delegation"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { testBotHost } from "../test-host"
import { type AnswerDelivery, deliverStoredAnswer, storeAnswer } from "./answer-delivery"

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

/** A request from bot 2, answered and waiting to go back. */
function setup(createdAt = Date.now()) {
  const fixture = testBotHost(storage())

  fixture.host.sql`INSERT INTO bot_requests
    (id, from_bot_id, from_name, task_id, text, hops, status, created_at)
    VALUES ('2:task', 2, 'Sam', 'task', 'Find it', 1, 'running', ${createdAt})`
  storeAnswer(
    fixture.host,
    { id: "2:task", status: "running", client_id: null },
    { outcome: "answered", text: "Found it", files: [] },
  )

  const delivered = () =>
    fixture.host.sql<{ status: string; delivered: number }>`
      SELECT status, delivered_at IS NOT NULL AS delivered FROM bot_requests`[0]

  return { ...fixture, delivered }
}

test("a failed handover keeps the answer and tries again later", async () => {
  const { host, scheduled, delivered } = setup()

  await deliverStoredAnswer(host, { id: "2:task" }, async () => {
    throw new Error("asker restarting")
  })

  expect(delivered()).toEqual({ status: "done", delivered: 0 })
  expect(scheduled.map((call) => [call.callback, call.payload])).toEqual([
    ["deliverAnswer", { id: "2:task" }],
  ])
})

test("a delivered answer is marked once and never handed over again", async () => {
  const { host, scheduled, delivered } = setup()
  const handed: AnswerDelivery[] = []
  const handOver = async (delivery: AnswerDelivery) => {
    handed.push(delivery)
  }

  await deliverStoredAnswer(host, { id: "2:task" }, handOver)
  await deliverStoredAnswer(host, { id: "2:task" }, handOver)

  expect(handed).toEqual([
    {
      fromBotId: 2,
      taskId: "task",
      answer: { outcome: "answered", text: "Found it", files: [] },
    },
  ])
  expect(delivered()).toEqual({ status: "done", delivered: 1 })
  expect(scheduled.map((call) => call.callback)).toEqual(["deliverAnswer"])
})

test("an answer past the asker's deadline stops being retried", async () => {
  const { host, scheduled, delivered } = setup(Date.now() - DELEGATION_DEADLINE_MS - 1)

  await deliverStoredAnswer(host, { id: "2:task" }, async () => {
    throw new Error("gone")
  })

  expect(delivered()).toEqual({ status: "done", delivered: 1 })
  expect(scheduled).toEqual([])
})
