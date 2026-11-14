import { expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { beginCheckpoint, finishCheckpoint, parseNumstat } from "./checkpoints"

const exec = async (argv: string[]) => {
  const [command = "git", ...args] = argv

  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
}

test("a turn's changes and the chat's so far come from real files", async () => {
  const root = mkdtempSync(join(tmpdir(), "kriya-checkpoint-"))
  const workTree = join(root, "bot-1")
  const place = { gitDir: join(root, ".checkpoints", "bot-1.git"), workTree }

  mkdirSync(join(workTree, "node_modules", "x"), { recursive: true })
  writeFileSync(join(workTree, "a.txt"), "one\ntwo\n")
  writeFileSync(join(workTree, "node_modules", "x", "big.js"), "ignored")

  try {
    const first = await beginCheckpoint(exec, place, "7")

    if (!first) throw new Error("no checkpoint")

    writeFileSync(join(workTree, "a.txt"), "one\nTWO\nthree\n")
    writeFileSync(join(workTree, "b.md"), "new\n")

    const turn1 = await finishCheckpoint(exec, place, first)

    expect(turn1?.files.map((file) => [file.path, file.status, file.added, file.removed])).toEqual([
      ["a.txt", "modified", 2, 1],
      ["b.md", "added", 1, 0],
    ])
    expect(turn1?.patch).toContain("+TWO")

    const second = await beginCheckpoint(exec, place, "7")

    if (!second) throw new Error("no checkpoint")

    renameSync(join(workTree, "b.md"), join(workTree, "c.md"))

    const turn2 = await finishCheckpoint(exec, place, second)

    expect(turn2?.files.map((file) => [file.path, file.status])).toEqual([["c.md", "renamed"]])
    // The chat's diff runs from its first capture: a.txt changed, c.md is new.
    expect(turn2?.chatFiles.map((file) => [file.path, file.status])).toEqual([
      ["a.txt", "modified"],
      ["c.md", "added"],
    ])

    const third = await beginCheckpoint(exec, place, "7")

    if (!third) throw new Error("no checkpoint")

    expect(await finishCheckpoint(exec, place, third)).toBeNull()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("numstat with renames and binaries parses", () => {
  const files = parseNumstat(
    "3\t1\ta.ts\0-\t-\timg.png\0" + "0\t0\t\0old.md\0new.md\0",
    "M\0a.ts\0A\0img.png\0R100\0old.md\0new.md\0",
  )

  expect(files).toEqual([
    { path: "a.ts", status: "modified", added: 3, removed: 1 },
    { path: "img.png", status: "added", added: 0, removed: 0, binary: true },
    { path: "new.md", oldPath: "old.md", status: "renamed", added: 0, removed: 0 },
  ])
})
