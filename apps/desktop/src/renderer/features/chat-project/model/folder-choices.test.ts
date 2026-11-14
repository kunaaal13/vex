import { expect, test } from "bun:test"

import type { Project } from "@kriyabot/protocol/projects"

import { addableFolders } from "./folder-choices"

const project = (id: number, runnerId: string, path: string): Project => ({
  id,
  name: `p${id}`,
  runnerId,
  path,
  defaultBranch: null,
  setupCommand: null,
  branchPrefix: "kriya/",
  botIds: null,
  engineIds: null,
  pinned: false,
  archived: id === 3,
  createdAt: 1,
})

test("folders already added on that runner are left out, archived ones too", () => {
  const dirs = [
    { name: "app", path: "/Users/ada/app", git: true },
    { name: "notes", path: "/Users/ada/notes", git: false },
    { name: "old", path: "/Users/ada/old", git: true },
  ]

  const projects = [
    project(1, "r1", "/Users/ada/app"),
    project(2, "r2", "/Users/ada/notes"),
    project(3, "r1", "/Users/ada/old"),
  ]

  expect(addableFolders(dirs, projects, "r1").map((dir) => dir.name)).toEqual(["notes"])
})
