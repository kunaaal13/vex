import { expect, test } from "bun:test"

import type { Project } from "@kriyabot/protocol/projects"

import { botTakesProjects, chatBranch, projectsForBot, runnerTakesProjects } from "./projects"

const project = (id: number, runnerId: string, archived = false): Project => ({
  id,
  name: `p${id}`,
  runnerId,
  path: `/Users/ada/p${id}`,
  defaultBranch: "main",
  setupCommand: null,
  pinned: false,
  archived,
  createdAt: 1,
})

test("only CLI bots on a runner take projects", () => {
  expect(botTakesProjects({ engineId: "claude-code", runnerId: "r1" })).toBe(true)
  expect(botTakesProjects({ engineId: "claude-code", runnerId: null })).toBe(false)
  expect(botTakesProjects({ engineId: "anthropic", runnerId: "r1" })).toBe(false)
})

test("a bot sees the live projects on its own runner", () => {
  const all = [project(1, "r1"), project(2, "r2"), project(3, "r1", true)]

  expect(projectsForBot(all, { engineId: "codex", runnerId: "r1" }).map((p) => p.id)).toEqual([1])
})

test("runners say whether they take projects", () => {
  expect(runnerTakesProjects({ capabilities: ["resume", "projects"] })).toBe(true)
  expect(runnerTakesProjects({ capabilities: ["resume"] })).toBe(false)
})

test("a chat's branch is its worktree's, else the project's", () => {
  const chat = { projectId: 1, environment: "checkout" as const, worktreePath: null, branch: null }

  expect(chatBranch(chat, project(1, "r1"))).toBe("main")
  expect(chatBranch({ ...chat, branch: "kriya/x" }, project(1, "r1"))).toBe("kriya/x")
})
