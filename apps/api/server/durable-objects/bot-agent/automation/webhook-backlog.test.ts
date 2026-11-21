import { afterEach, expect, test } from "bun:test"

import { appendEvent } from "@vex/server/chat/event-store"
import { createThread, endTurn, startTurn } from "@vex/server/chat/thread-store"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { testBotHost } from "../test-host"
import type { BackgroundTurn, BackgroundTurnInput } from "../types"
import { queueDelivery, runWebhookDelivery } from "./webhook-backlog"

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

/** A webhook chat whose background turns are admitted for real and end when the test says. */
function setup() {
  const started: BackgroundTurnInput[] = []
  const endings: (() => void)[] = []
  let busy = false

  const fixture = testBotHost(storage(), {
    backgroundTurn: (input) => {
      if (busy) return Promise.resolve<BackgroundTurn>({ status: "busy" })

      const turnId = startTurn(fixture.host.storage, input.threadId, 200)

      appendEvent(fixture.host.storage, {
        threadId: input.threadId,
        turnId,
        event: {
          type: "user_msg",
          text: input.text,
          clientId: input.clientId,
          origin: input.origin,
        },
        at: 200,
      })
      started.push(input)

      return new Promise<BackgroundTurn>((resolve) => {
        endings.push(() => {
          endTurn(fixture.host.storage, turnId, "done", 300)
          resolve({ status: "ran", turnId, reply: "ok" })
        })
      })
    },
  })

  const threadId = createThread(fixture.host.storage, 100)
  const delivery = (n: number) => ({
    clientId: `hook:1:${n}`,
    webhookId: 1,
    threadId,
    text: `delivery ${n}`,
    label: "Deploys",
    at: Date.now() + n,
  })
  const waiting = () =>
    fixture.host.sql<{
      client_id: string
    }>`SELECT client_id FROM webhook_backlog ORDER BY created_at`

  return {
    ...fixture,
    threadId,
    started,
    endings,
    delivery,
    waiting,
    setBusy: (value: boolean) => {
      busy = value
    },
  }
}

test("a delivery to a busy chat waits, then runs once the chat is free", async () => {
  const { host, threadId, started, scheduled, delivery, waiting } = setup()
  const running = startTurn(host.storage, threadId, 150)

  await queueDelivery(host, delivery(1))

  expect(started).toEqual([])
  expect(waiting()).toEqual([{ client_id: "hook:1:1" }])
  expect(scheduled.map((call) => [call.callback, call.payload])).toEqual([
    ["runWebhookDelivery", { clientId: "hook:1:1" }],
  ])

  endTurn(host.storage, running, "done", 160)
  await runWebhookDelivery(host, { clientId: "hook:1:1" })

  expect(started.map((input) => [input.clientId, input.origin])).toEqual([["hook:1:1", "external"]])
  expect(waiting()).toEqual([])
})

test("deliveries that queue up run one after another, in the order they came", async () => {
  const { host, started, endings, delivery, waiting, settle } = setup()

  await queueDelivery(host, delivery(1))
  await queueDelivery(host, delivery(2))

  expect(started.map((input) => input.clientId)).toEqual(["hook:1:1"])
  expect(waiting()).toEqual([{ client_id: "hook:1:2" }])

  endings[0]?.()
  await settle()

  expect(started.map((input) => input.clientId)).toEqual(["hook:1:1", "hook:1:2"])
  expect(waiting()).toEqual([])
})

test("a turn that finds the chat busy leaves the delivery waiting and checks back", async () => {
  const { host, scheduled, delivery, waiting, settle, setBusy } = setup()

  setBusy(true)
  await queueDelivery(host, delivery(1))
  await settle()

  expect(waiting()).toEqual([{ client_id: "hook:1:1" }])
  expect(scheduled.map((call) => call.callback)).toEqual(["runWebhookDelivery"])
})
