import { expect, test } from "bun:test"

import { lookOf } from "@vex/core/bots/avatars"
import type { Bot } from "@vex/core/bots/schema"
import type { Project } from "@vex/core/projects/schema"

import {
  botFitsProject,
  botTakesProjects,
  chatBranch,
  projectsForBot,
  runnerTakesProjects,
  teamBots,
  teamChoice,
} from "./projects"

const project = (id: number, runnerId: string, archived = false): Project => ({
  id,
  name: `p${id}`,
  runnerId,
  path: `/Users/ada/p${id}`,
  defaultBranch: "main",
  setupCommand: null,
  branchPrefix: "kriya/",
  botIds: [],
  pinned: false,
  archived,
  createdAt: 1,
})

/** A bot with `id` on `engineId`, placed on `runnerId`. */
const teamBot = (id: number, engineId: string, runnerId: string | null): Bot => ({
  id,
  name: `b${id}`,
  role: "",
  avatar: lookOf("blue-rectangle"),
  engineId,
  model: "m",
  createdAt: 1,
  mcpServerIds: [],
  toolsOff: [],
  skillIds: [],
  runnerId,
  runsOnly: false,
  starterPrompts: [],
  kind: "bot",
  backgroundModel: null,
  backgroundMcp: true,
  pinned: false,
  hidden: false,
  muted: false,
  paused: false,
  section: null,
  fallbacks: [],
})

test("only CLI bots on a runner take projects", () => {
  expect(botTakesProjects({ engineId: "claude-code", runnerId: "r1" })).toBe(true)
  expect(botTakesProjects({ engineId: "claude-code", runnerId: null })).toBe(false)
  expect(botTakesProjects({ engineId: "anthropic", runnerId: "r1" })).toBe(false)
})

test("a bot's chat can pick any live project on its runner, team or not", () => {
  const all = [
    project(1, "r1"),
    project(2, "r2"),
    project(3, "r1", true),
    { ...project(5, "r1"), botIds: [9] },
  ]
  const bot = { id: 9, engineId: "codex", runnerId: "r1" }

  expect(projectsForBot(all, bot).map((p) => p.id)).toEqual([1, 5])
})

test("a new chat from the project's page picks from its team", () => {
  const bot = { id: 9, engineId: "codex", runnerId: null, runsOnly: false }

  expect(botFitsProject(bot, project(1, "r1"))).toBe(false)
  expect(botFitsProject(bot, { ...project(1, "r1"), botIds: [9] })).toBe(true)
  expect(
    botFitsProject({ ...bot, engineId: "anthropic" }, { ...project(1, "r1"), botIds: [9] }),
  ).toBe(false)
  expect(botFitsProject(bot, { ...project(1, "r1", true), botIds: [9] })).toBe(false)
  expect(botFitsProject({ ...bot, runsOnly: true }, { ...project(1, "r1"), botIds: [9] })).toBe(
    false,
  )
  expect(
    botFitsProject(
      { ...bot, runnerId: "r1", runsOnly: true },
      { ...project(1, "r1"), botIds: [9] },
    ),
  ).toBe(true)
})

test("the team lists its bots in order; any Codex or Claude Code bot can join", () => {
  const bots = [
    teamBot(1, "codex", "r1"),
    teamBot(2, "claude-code", "r1"),
    teamBot(3, "anthropic", "r1"),
    teamBot(4, "codex", "r2"),
  ]
  const p = { ...project(1, "r1"), botIds: [2, 7] }

  expect(teamBots(p, bots).map((bot) => bot.id)).toEqual([2])
  expect(bots.map((bot) => teamChoice(p, bot))).toEqual(["add", "member", "api", "add"])
  expect(teamChoice(p, { ...teamBot(5, "codex", "r1"), runnerId: null })).toBe("add")
  expect(teamChoice(p, { ...teamBot(6, "codex", "r1"), runsOnly: true })).toBe("add")
  expect(teamChoice(p, { ...teamBot(7, "codex", "r2"), runsOnly: true })).toBe("member")
  expect(teamChoice(p, { ...teamBot(8, "codex", "r2"), runsOnly: true })).toBe("elsewhere")
  expect(teamChoice(p, { ...teamBot(9, "codex", null), runsOnly: true })).toBe("elsewhere")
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
