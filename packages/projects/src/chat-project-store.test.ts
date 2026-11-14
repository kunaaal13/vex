import { afterEach, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { sqliteStorage } from "@kriyabot/test-support/sqlite-storage"

import { bindChatProject, chatProjectOf, copyChatProject } from "./chat-project-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)
  storage.sql.exec("INSERT INTO threads (id, title, created_at) VALUES (1, NULL, 0), (2, NULL, 0)")

  return storage
}

const CHECKOUT = {
  projectId: 4,
  environment: "checkout" as const,
  worktreePath: null,
  branch: null,
}

test("a chat without messages takes a project, and gives it back", () => {
  const storage = setup()

  expect(chatProjectOf(storage, 1)).toBeNull()
  expect(bindChatProject(storage, 1, CHECKOUT)).toBeNull()
  expect(chatProjectOf(storage, 1)).toEqual(CHECKOUT)
  expect(bindChatProject(storage, 1, null)).toBeNull()
  expect(chatProjectOf(storage, 1)).toBeNull()
})

test("a started chat keeps its folder, and a missing one is refused", () => {
  const storage = setup()

  storage.sql.exec("INSERT INTO turns (thread_id, started_at) VALUES (1, 0)")

  expect(bindChatProject(storage, 1, CHECKOUT)).toBe("started")
  expect(bindChatProject(storage, 9, CHECKOUT)).toBe("missing")
})

test("a branch gets its chat's project", () => {
  const storage = setup()

  bindChatProject(storage, 1, CHECKOUT)
  copyChatProject(storage, 1, 2)

  expect(chatProjectOf(storage, 2)).toEqual(CHECKOUT)
})
