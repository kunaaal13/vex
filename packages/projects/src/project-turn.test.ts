import { expect, test } from "bun:test"

import type { ChatProject, Project } from "@kriyabot/protocol/projects"

import { projectTurn } from "./project-turn"

const PROJECT: Project = {
  id: 7,
  name: "site",
  runnerId: "r1",
  path: "/Users/ada/code/site",
  defaultBranch: "main",
  setupCommand: null,
  pinned: false,
  archived: false,
  createdAt: 1,
}

const CHECKOUT: ChatProject = {
  projectId: 7,
  environment: "checkout",
  worktreePath: null,
  branch: null,
}

test("a chat without a project works in the bot's folder", () => {
  expect(projectTurn(null, null, "r1")).toEqual({ kind: "bot" })
  expect(projectTurn(null, null, null)).toEqual({ kind: "bot" })
})

test("a checkout chat works in the project folder on its runner", () => {
  expect(projectTurn(CHECKOUT, PROJECT, "r1")).toEqual({
    kind: "project",
    project: { id: 7, path: "/Users/ada/code/site" },
  })
})

test("a worktree chat works in its own worktree, with the project's setup command", () => {
  const worktree: ChatProject = {
    projectId: 7,
    environment: "worktree",
    worktreePath: "/Users/ada/code/site/.kriya/worktrees/ada-1-2",
    branch: "kriya/ada-1-2",
  }

  expect(projectTurn(worktree, { ...PROJECT, setupCommand: "bun install" }, "r1")).toEqual({
    kind: "project",
    project: {
      id: 7,
      path: "/Users/ada/code/site",
      worktree: { slug: "ada-1-2", branch: "kriya/ada-1-2", setupCommand: "bun install" },
    },
  })

  expect(
    projectTurn({ ...worktree, worktreePath: "/Users/ada/elsewhere" }, PROJECT, "r1"),
  ).toMatchObject({ kind: "refused" })
})

test("a deleted project, the sandbox and another runner refuse the turn", () => {
  expect(projectTurn(CHECKOUT, null, "r1")).toMatchObject({ kind: "refused" })
  expect(projectTurn(CHECKOUT, PROJECT, null)).toMatchObject({ kind: "refused" })
  expect(projectTurn(CHECKOUT, PROJECT, "r2")).toMatchObject({ kind: "refused" })
})
