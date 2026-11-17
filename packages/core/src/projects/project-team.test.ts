import { expect, test } from "bun:test"

import type { Project } from "@vex/core/protocol/projects"

import { onTeam, projectsOfBot, withoutTeamMember, withTeamMember } from "./project-team"

const project = (id: number, botIds: number[], archived = false): Project => ({
  id,
  name: `p${id}`,
  runnerId: "r1",
  path: `/Users/ada/p${id}`,
  defaultBranch: "main",
  setupCommand: null,
  branchPrefix: "kriya/",
  botIds,
  pinned: false,
  archived,
  createdAt: 1,
})

test("a bot joins a team once, at the end", () => {
  expect(withTeamMember([1, 2], 3)).toEqual([1, 2, 3])
  expect(withTeamMember([1, 2], 1)).toEqual([1, 2])
  expect(withTeamMember([], 4)).toEqual([4])
})

test("a bot leaves a team", () => {
  expect(withoutTeamMember([1, 2, 3], 2)).toEqual([1, 3])
  expect(withoutTeamMember([1], 9)).toEqual([1])
})

test("a bot works in the live projects whose team has it", () => {
  const all = [project(1, [3]), project(2, [4]), project(3, [3], true), project(4, [5, 3])]

  expect(onTeam(all[0]!, 3)).toBe(true)
  expect(onTeam(all[1]!, 3)).toBe(false)
  expect(projectsOfBot(all, 3).map((p) => p.id)).toEqual([1, 4])
})
