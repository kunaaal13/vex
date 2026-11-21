import { afterEach, expect, test } from "bun:test"

import { createThread } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  deleteWebhook,
  insertWebhook,
  markWebhookDelivery,
  setWebhookSecret,
  setWebhookSigningSecret,
  updateWebhook,
  webhookAuthCurrent,
  webhookRow,
} from "./webhook-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function fixture(signingSecret: string | null = null) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const id = insertWebhook(
    storage,
    {
      name: "Fixture hook",
      instruction: "Fixture instruction",
      secretHash: "fixture-url-marker",
      signingSecret,
      threadId: createThread(storage, 10),
      preset: "custom",
      filters: undefined,
    },
    10,
  )
  const snapshot = webhookRow(storage, id)

  if (!snapshot) throw new Error("Expected a fixture webhook row")

  return { storage, id, snapshot }
}

test("the current webhook authorization stays valid across delivery history and non-auth settings edits", () => {
  const { storage, id, snapshot } = fixture()

  expect(webhookAuthCurrent(storage, snapshot)).toBe(true)

  markWebhookDelivery(storage, id, 11)
  updateWebhook(storage, id, {
    name: "Renamed fixture",
    instruction: "Different fixture instruction",
  })

  expect(webhookAuthCurrent(storage, snapshot)).toBe(true)
})

test("rotating a webhook URL stops old authorization without blocking the current row", () => {
  const { storage, id, snapshot } = fixture()

  setWebhookSecret(storage, id, "fixture-replacement-url-marker")

  expect(webhookAuthCurrent(storage, snapshot)).toBe(false)

  const current = webhookRow(storage, id)

  if (!current) throw new Error("Expected the rotated fixture webhook row")

  expect(webhookAuthCurrent(storage, current)).toBe(true)
})

test.each(["enable", "rotate", "disable"])(
  "a prior webhook authorization is invalid after a signing settings change: %s",
  (change) => {
    const { storage, id, snapshot } = fixture(change === "enable" ? null : "fixture-signer")

    expect(webhookAuthCurrent(storage, snapshot)).toBe(true)

    setWebhookSigningSecret(storage, id, change === "disable" ? null : "fixture-new-signer")

    expect(webhookAuthCurrent(storage, snapshot)).toBe(false)

    const current = webhookRow(storage, id)

    if (!current) throw new Error("Expected the updated fixture webhook row")

    expect(webhookAuthCurrent(storage, current)).toBe(true)
  },
)

test("deleting a webhook makes its prior authorization invalid", () => {
  const { storage, id, snapshot } = fixture()

  deleteWebhook(storage, id)

  expect(webhookAuthCurrent(storage, snapshot)).toBe(false)
})
