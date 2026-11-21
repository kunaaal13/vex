import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { botFolder, checkpointPlace } from "./work-folders"

const root = mkdtempSync(join(tmpdir(), "vex-work-folders-"))

afterAll(() => rmSync(root, { recursive: true, force: true }))

test("a bot folder is one plain name inside the root", () => {
  expect(botFolder(root, "bot-1")).toBe(join(root, "bot-1"))
})

test.each(["../x", "a/b", "..", "", "/etc", "a\\b"])("botFolder refuses %p", (folder) => {
  expect(() => botFolder(root, folder)).toThrow("Refused an unsafe bot folder")
})

test("a bot folder that is a symlink out of the root is refused", () => {
  symlinkSync(tmpdir(), join(root, "bot-link"))

  expect(() => botFolder(root, "bot-link")).toThrow("Refused an unsafe bot folder")
})

test("checkpoints live under the root, per bot and per project worktree", () => {
  expect(checkpointPlace(root, "bot-1", "/w", undefined).gitDir).toBe(
    join(root, ".checkpoints", "bot-1.git"),
  )
  expect(
    checkpointPlace(root, "bot-1", "/w", {
      id: 7,
      path: "/p",
      worktree: { slug: "s", branch: "b", setupCommand: null },
    }).gitDir,
  ).toBe(join(root, ".checkpoints", "projects", "7", "bot-1-s.git"))
})
