import { afterEach, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  bindChatProject,
  bindChatRunner,
  chatHasTurnOrEvent,
  chatPlacementMatches,
  chatPlacementOf,
  chatProjectOf,
  chatRunnerOf,
  copyChatProject,
  queueChatPlacement,
  setChatBranch,
} from "./chat-project-store"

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

test("placement picks run in call order in one chat without delaying another", async () => {
  const storage = setup()
  const pending = new Map<number, Promise<void>>()
  const allowRunner = Promise.withResolvers<void>()
  const runner = { kind: "runner" as const, runnerId: "fixture-runner" }
  const runnerPick = queueChatPlacement(pending, 1, async () => {
    await allowRunner.promise
    expect(bindChatRunner(storage, 1, runner, false)).toBeNull()
  })
  const projectPick = queueChatPlacement(pending, 1, async () => {
    expect(chatRunnerOf(storage, 1)).toEqual(runner)
    expect(bindChatProject(storage, 1, CHECKOUT)).toBeNull()
  })

  await queueChatPlacement(pending, 2, async () => {
    expect(bindChatProject(storage, 2, CHECKOUT)).toBeNull()
  })

  expect(chatProjectOf(storage, 2)).toEqual(CHECKOUT)
  expect(chatProjectOf(storage, 1)).toBeNull()
  expect(pending.get(1)).toBe(projectPick)

  allowRunner.resolve()
  await Promise.all([runnerPick, projectPick])
  expect(chatProjectOf(storage, 1)).toEqual(CHECKOUT)
  expect(pending.size).toBe(0)
})

test("a refused placement pick reports its own error and leaves its successor queued", async () => {
  const pending = new Map<number, Promise<void>>()
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const refusal = new Error("Fixture runner disconnected")
  const runnerPick = queueChatPlacement(pending, 1, () => first.promise)
  const projectPick = queueChatPlacement(pending, 1, () => second.promise)
  const outcome = runnerPick.catch((cause: unknown) => cause)

  first.reject(refusal)
  expect(await outcome).toBe(refusal)
  expect(pending.get(1)).toBe(projectPick)

  second.resolve()
  await projectPick
  expect(pending.size).toBe(0)
})

test("a chat without messages takes a project, and gives it back", () => {
  const storage = setup()

  expect(chatProjectOf(storage, 1)).toBeNull()
  expect(bindChatProject(storage, 1, CHECKOUT)).toBeNull()
  expect(chatProjectOf(storage, 1)).toEqual(CHECKOUT)
  expect(bindChatProject(storage, 1, null)).toBeNull()
  expect(chatProjectOf(storage, 1)).toBeNull()
})

test("a turn or retained history fixes placement, and a missing chat is still refused", () => {
  const storage = setup()

  expect(chatHasTurnOrEvent(storage, 1)).toBe(false)
  storage.sql.exec("INSERT INTO turns (id, thread_id, started_at) VALUES (10, 1, 0)")

  expect(chatHasTurnOrEvent(storage, 1)).toBe(true)
  expect(bindChatProject(storage, 1, CHECKOUT)).toBe("started")
  expect(chatHasTurnOrEvent(storage, 2)).toBe(false)

  // Back the history fixture with the first chat's turn to exercise the event branch alone.
  storage.sql.exec(
    "INSERT INTO events (thread_id, turn_id, at, type, payload) VALUES (2, 10, 0, 'reasoning', ?)",
    '{"type":"reasoning","delta":"Fixture history"}',
  )
  expect(chatHasTurnOrEvent(storage, 2)).toBe(true)
  expect(bindChatProject(storage, 2, CHECKOUT)).toBe("started")
  expect(bindChatRunner(storage, 2, null, false)).toBe("started")
  expect(chatHasTurnOrEvent(storage, 9)).toBe(false)
  expect(bindChatProject(storage, 9, CHECKOUT)).toBe("missing")
})

test("a branch gets its chat's project", () => {
  const storage = setup()

  bindChatProject(storage, 1, CHECKOUT)
  copyChatProject(storage, 1, 2)

  expect(chatProjectOf(storage, 2)).toEqual(CHECKOUT)
})

test("a chat without messages picks where it runs, and can let go of its project", () => {
  const storage = setup()

  expect(chatRunnerOf(storage, 1)).toBeNull()
  bindChatProject(storage, 1, CHECKOUT)

  expect(bindChatRunner(storage, 1, { kind: "runner", runnerId: "r2" }, false)).toBeNull()
  expect(chatRunnerOf(storage, 1)).toEqual({ kind: "runner", runnerId: "r2" })
  expect(chatProjectOf(storage, 1)).toEqual(CHECKOUT)

  expect(bindChatRunner(storage, 1, { kind: "cloud" }, true)).toBeNull()
  expect(chatRunnerOf(storage, 1)).toEqual({ kind: "cloud" })
  expect(chatProjectOf(storage, 1)).toBeNull()

  expect(bindChatRunner(storage, 1, null, false)).toBeNull()
  expect(chatRunnerOf(storage, 1)).toBeNull()
})

test("a started chat keeps where it runs, and a branch runs where its chat does", () => {
  const storage = setup()

  bindChatRunner(storage, 1, { kind: "cloud" }, false)
  copyChatProject(storage, 1, 2)

  expect(chatRunnerOf(storage, 2)).toEqual({ kind: "cloud" })

  storage.sql.exec("INSERT INTO turns (thread_id, started_at) VALUES (1, 0)")

  expect(bindChatRunner(storage, 1, null, false)).toBe("started")
  expect(bindChatRunner(storage, 9, null, false)).toBe("missing")
})

test("a branch update does not change a chat's workspace placement", () => {
  const storage = setup()

  bindChatProject(storage, 1, CHECKOUT)

  const placement = chatPlacementOf(storage, 1)

  if (!placement) throw new Error("Expected a chat placement")

  expect(chatPlacementMatches(storage, 1, placement)).toBe(true)
  setChatBranch(storage, 1, "topic")
  expect(chatPlacementMatches(storage, 1, placement)).toBe(true)
})

test("a different project, environment or worktree path invalidates a placement", () => {
  const storage = setup()
  const worktree = { ...CHECKOUT, environment: "worktree" as const, worktreePath: "/fixture/one" }

  bindChatProject(storage, 1, worktree)

  const placement = chatPlacementOf(storage, 1)

  if (!placement) throw new Error("Expected a chat placement")

  bindChatProject(storage, 1, { ...worktree, projectId: 5 })
  expect(chatPlacementMatches(storage, 1, placement)).toBe(false)
  bindChatProject(storage, 1, { ...worktree, environment: "checkout" })
  expect(chatPlacementMatches(storage, 1, placement)).toBe(false)
  bindChatProject(storage, 1, { ...worktree, worktreePath: "/fixture/two" })
  expect(chatPlacementMatches(storage, 1, placement)).toBe(false)
})

test("placement distinguishes a missing chat and detects explicit runner changes", () => {
  const storage = setup()
  const inherited = chatPlacementOf(storage, 1)

  if (!inherited) throw new Error("Expected an unbound chat placement")

  expect(chatPlacementOf(storage, 9)).toBeNull()
  expect(chatPlacementMatches(storage, 1, inherited)).toBe(true)
  bindChatRunner(storage, 1, { kind: "runner", runnerId: "r2" }, false)
  expect(chatPlacementMatches(storage, 1, inherited)).toBe(false)

  const explicit = chatPlacementOf(storage, 1)

  if (!explicit) throw new Error("Expected a chat placement")

  bindChatRunner(storage, 1, { kind: "runner", runnerId: "r3" }, false)
  expect(chatPlacementMatches(storage, 1, explicit)).toBe(false)
  storage.sql.exec("DELETE FROM threads WHERE id = ?", 1)
  expect(chatPlacementMatches(storage, 1, inherited)).toBe(false)
})
