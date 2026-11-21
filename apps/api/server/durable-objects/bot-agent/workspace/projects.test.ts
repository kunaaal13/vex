import { afterEach, expect, mock, test } from "bun:test"

import type { GitAction, GitResult } from "@vex/core/projects/schema"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { bindChatProject, chatProjectOf } from "@vex/server/projects/chat-project-store"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import type { BotHost } from "../host"

await mock.module("agents", () => ({
  getAgentByName: async () => ({
    getBot: () => ({ id: 1, engineId: "codex", runnerId: "runner" }),
    projectFor: () => ({ id: 1, runnerId: "runner", botIds: [1], path: "/fixture" }),
  }),
}))

const { chatGit } = await import("./projects")

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function result(branch: string): GitResult {
  return {
    status: {
      branch,
      upstream: null,
      ahead: 0,
      behind: 0,
      files: [],
      patch: "",
      remote: false,
      gh: false,
      branches: [],
      pullRequest: null,
    },
    output: "",
    url: null,
  }
}

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)
  storage.sql.exec("INSERT INTO threads (id, created_at) VALUES (1, 0)")
  bindChatProject(storage, 1, {
    projectId: 1,
    environment: "checkout",
    worktreePath: null,
    branch: "old",
  })

  const started = Promise.withResolvers<void>()
  const stale = Promise.withResolvers<GitResult>()
  const runner = {
    runGit: async ({ action }: { action: GitAction }) => {
      if (action.kind === "status") {
        started.resolve()

        return stale.promise
      }

      return result("new")
    },
  }
  // Only the local storage, Hub/runner bindings and thread broadcasts participate in this fixture.
  const fixture = {
    name: "fixture:1",
    storage,
    env: { USER_HUB: {}, RUNNER_HUB: { getByName: () => runner } },
    broadcast: () => undefined,
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const host = fixture as unknown as BotHost

  return { host, storage, started, stale }
}

const changed = new Error("busy: This chat's workspace changed. Check its project and try again.")

test("an older Git status cannot succeed after a switch has published its branch", async () => {
  const { host, storage, started, stale } = setup()
  const read = chatGit(host, { threadId: 1, action: { kind: "status" } })
  const rejected = read.catch((cause: unknown) => cause)

  await Promise.race([started.promise, read])
  expect(
    await chatGit(host, { threadId: 1, action: { kind: "switch", branch: "new", create: false } }),
  ).toEqual(result("new"))

  stale.resolve(result("old"))
  expect(await rejected).toEqual(changed)
  expect(chatProjectOf(storage, 1)?.branch).toBe("new")
})

test("an older Git status cannot succeed after the chat leaves its project", async () => {
  const { host, storage, started, stale } = setup()
  const read = chatGit(host, { threadId: 1, action: { kind: "status" } })
  const rejected = read.catch((cause: unknown) => cause)

  await Promise.race([started.promise, read])
  expect(bindChatProject(storage, 1, null)).toBeNull()

  stale.resolve(result("old"))
  expect(await rejected).toEqual(changed)
  expect(chatProjectOf(storage, 1)).toBeNull()
})
