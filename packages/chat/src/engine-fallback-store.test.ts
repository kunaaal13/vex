import { afterEach, expect, test } from "bun:test"

import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { USER_HUB_MIGRATIONS } from "@kriyabot/database/user-hub"
import { sqliteStorage } from "@kriyabot/test-support/sqlite-storage"

import { clearEngineFailures, engineFailures, noteEngineFailure } from "./engine-fallback-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function hubStorage() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  return storage
}

test("a failure is kept until it cools down, then dropped", () => {
  const storage = hubStorage()
  const failure = {
    engineId: "codex",
    model: "default",
    reason: "limit" as const,
    at: 0,
    until: 100,
  }

  noteEngineFailure(storage, failure)
  expect(engineFailures(storage, 50)).toEqual([failure])
  expect(engineFailures(storage, 100)).toEqual([])
  expect(engineFailures(storage, 50)).toEqual([])
})

test("a newer failure replaces the engine and model's last, and success clears the engine", () => {
  const storage = hubStorage()

  noteEngineFailure(storage, {
    engineId: "openai",
    model: "a",
    reason: "provider",
    at: 0,
    until: 10,
  })
  noteEngineFailure(storage, {
    engineId: "openai",
    model: "a",
    reason: "credits",
    at: 5,
    until: 50,
  })
  noteEngineFailure(storage, {
    engineId: "openai",
    model: "b",
    reason: "provider",
    at: 6,
    until: 60,
  })
  noteEngineFailure(storage, {
    engineId: "codex",
    model: "default",
    reason: "signin",
    at: 7,
    until: 70,
  })

  expect(engineFailures(storage, 8).map((failure) => [failure.model, failure.reason])).toEqual([
    ["a", "credits"],
    ["b", "provider"],
    ["default", "signin"],
  ])

  clearEngineFailures(storage, "openai")
  expect(engineFailures(storage, 8).map((failure) => failure.engineId)).toEqual(["codex"])
})
