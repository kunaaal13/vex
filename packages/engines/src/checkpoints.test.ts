import { expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { errorMessage } from "@vex/core/shared/errors"

import {
  beginCheckpoint,
  countStatus,
  finishCheckpoint,
  parseNumstat,
  restoreCheckpoint,
  turnRef,
  UNDO_REF,
} from "./checkpoints"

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

test("a restore puts a turn's files back, and undo puts them forward again", async () => {
  const root = mkdtempSync(join(tmpdir(), "kriya-restore-"))
  const workTree = join(root, "bot-1")
  const place = { gitDir: join(root, ".checkpoints", "bot-1.git"), workTree }
  const read = (path: string) => readFileSync(join(workTree, path), "utf8")

  mkdirSync(workTree, { recursive: true })
  writeFileSync(join(workTree, "a.txt"), "one\n")
  writeFileSync(join(workTree, "gone.txt"), "keep me\n")

  try {
    const first = await beginCheckpoint(exec, place, "7", 1)

    if (!first) throw new Error("no checkpoint")

    mkdirSync(join(workTree, "src", "deep"), { recursive: true })
    mkdirSync(join(workTree, "node_modules", "x"), { recursive: true })
    writeFileSync(join(workTree, "a.txt"), "changed\n")
    writeFileSync(join(workTree, "src", "deep", "new.ts"), "new\n")
    writeFileSync(join(workTree, "node_modules", "x", "dep.js"), "dep\n")
    rmSync(join(workTree, "gone.txt"))

    const turn1 = await finishCheckpoint(exec, place, first)

    expect(turn1?.turnRef).toBe(turnRef("7", 1))

    // A turn that changes nothing drops its ref.
    const second = await beginCheckpoint(exec, place, "7", 2)

    if (!second) throw new Error("no checkpoint")

    expect(await finishCheckpoint(exec, place, second)).toBeNull()
    const kept = await exec([
      "git",
      `--git-dir=${place.gitDir}`,
      "rev-parse",
      "--verify",
      turnRef("7", 2),
    ]).then(
      () => true,
      () => false,
    )

    expect(kept).toBe(false)

    // A file the user wrote after the turn is captured, so the undo brings it back too.
    writeFileSync(join(workTree, "later.md"), "later\n")

    expect(await restoreCheckpoint(exec, place, turnRef("7", 1))).toEqual({
      restored: 2,
      removed: 2,
    })
    expect(read("a.txt")).toBe("one\n")
    expect(read("gone.txt")).toBe("keep me\n")
    expect(existsSync(join(workTree, "src"))).toBe(false)
    expect(existsSync(join(workTree, "later.md"))).toBe(false)
    // Excluded paths are never captured, so never touched.
    expect(read("node_modules/x/dep.js")).toBe("dep\n")

    await restoreCheckpoint(exec, place, UNDO_REF)

    expect(read("a.txt")).toBe("changed\n")
    expect(read("src/deep/new.ts")).toBe("new\n")
    expect(read("later.md")).toBe("later\n")
    expect(existsSync(join(workTree, "gone.txt"))).toBe(false)

    const missing = await restoreCheckpoint(exec, place, turnRef("7", 9)).then(
      () => "",
      (cause: unknown) => errorMessage(cause, ""),
    )

    expect(missing).toBe("That checkpoint is no longer kept")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("status letters count by kind", () => {
  expect(countStatus("M\0a\0A\0b\0D\0c\0T\0d\0", "AMT")).toBe(3)
  expect(countStatus("M\0a\0A\0b\0D\0c\0", "D")).toBe(1)
  expect(countStatus("", "D")).toBe(0)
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

test("a vex checkpoint keeps its base and revert with legacy wire refs", async () => {
  const root = mkdtempSync(join(tmpdir(), "kriya-legacy-ref-"))
  const workTree = join(root, "bot-1")
  const place = { gitDir: join(root, ".checkpoints", "bot-1.git"), workTree }
  const read = (path: string) => readFileSync(join(workTree, path), "utf8")

  mkdirSync(workTree, { recursive: true })
  writeFileSync(join(workTree, "a.txt"), "one\n")

  try {
    // A capture made while Vex wrote its own prefix.
    const first = await beginCheckpoint(exec, place, "7", 1)

    if (!first) throw new Error("no checkpoint")

    const vexChat = "refs/vex/chats/7"
    const vexTurn = "refs/vex/turns/7/1"
    const legacyTurn = turnRef("7", 1)

    await exec(["git", `--git-dir=${place.gitDir}`, "update-ref", vexChat, first.base])
    await exec(["git", `--git-dir=${place.gitDir}`, "update-ref", vexTurn, first.before])

    // Only the Vex names remain, as on a runner that has not migrated its refs.
    await exec(["git", `--git-dir=${place.gitDir}`, "update-ref", "-d", "refs/kriya/chats/7"])
    await exec(["git", `--git-dir=${place.gitDir}`, "update-ref", "-d", legacyTurn])

    writeFileSync(join(workTree, "a.txt"), "changed\n")

    // The legacy wire ref still restores the Vex-only checkpoint.
    const restored = await restoreCheckpoint(exec, place, legacyTurn)

    expect(restored.restored).toBe(1)
    expect(read("a.txt")).toBe("one\n")
    const alias = await exec(["git", `--git-dir=${place.gitDir}`, "rev-parse", legacyTurn])

    expect(alias.trim()).toBe(first.before)

    // The next turn adopts the Vex base instead of starting a new one.
    const next = await beginCheckpoint(exec, place, "7", 2)

    if (!next) throw new Error("no checkpoint")

    expect(next.base).toBe(first.base)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
