import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import type { ChangedFile } from "@vex/core/engines/events"
import { errorMessage } from "@vex/core/utils/errors"
import { GIT_TEST_TIMEOUT_MS, gitSandbox } from "@vex/test-support/git"

import {
  beginCheckpoint,
  collectCheckpointGarbage,
  countStatus,
  type Exec,
  type ExecLimit,
  finishCheckpoint,
  LOOSE_OBJECT_LIMIT,
  looseObjectCount,
  MAX_PATCH_BYTES,
  parseGitlinks,
  parseNumstat,
  restoreCheckpoint,
  turnRef,
  UNDO_REF,
} from "./checkpoints"

const sandbox = gitSandbox()
const { exec } = sandbox

setDefaultTimeout(GIT_TEST_TIMEOUT_MS)

afterAll(() => sandbox.close())

test("a turn's changes and the chat's so far come from real files", async () => {
  const root = sandbox.directory("kriya-checkpoint-")
  const workTree = join(root, "bot-1")
  const place = { gitDir: join(root, ".checkpoints", "bot-1.git"), workTree }

  mkdirSync(join(workTree, "node_modules", "x"), { recursive: true })
  writeFileSync(join(workTree, "a.txt"), "one\ntwo\n")
  writeFileSync(join(workTree, "node_modules", "x", "big.js"), "ignored")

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
})

/** A turn that writes one file, captured through `execFor`; returns its `changes` event. */
async function oneFileTurn(execFor: Exec, prefix: string) {
  const root = sandbox.directory(prefix)
  const workTree = join(root, "bot-1")
  const place = { gitDir: join(root, ".checkpoints", "bot-1.git"), workTree }

  mkdirSync(workTree, { recursive: true })

  const checkpoint = await beginCheckpoint(execFor, place, "7")

  if (!checkpoint) throw new Error("no checkpoint")

  writeFileSync(join(workTree, "big.txt"), "line\n".repeat(10))

  return finishCheckpoint(execFor, place, checkpoint)
}

/** Whether `argv` asks for the patch text (the only diff without `--numstat` or `--name-status`). */
const isPatch = (argv: string[]) => argv.includes("--no-ext-diff")

const bigFile: ChangedFile[] = [{ path: "big.txt", status: "added", added: 10, removed: 0 }]

test("the patch is asked for with its byte limit, and output past it only truncates", async () => {
  const limits: (ExecLimit | undefined)[] = []
  const capped: Exec = async (argv, limit) => {
    if (!isPatch(argv)) return exec(argv)

    limits.push(limit)

    // An exec that stops at the limit hands back what it read, a little past it.
    return "x".repeat((limit?.maxBytes ?? MAX_PATCH_BYTES) + 1)
  }

  const changes = await oneFileTurn(capped, "kriya-patch-cap-")

  expect(limits).toEqual([{ maxBytes: MAX_PATCH_BYTES }, { maxBytes: MAX_PATCH_BYTES }])
  expect(changes?.files).toEqual(bigFile)
  expect(changes?.patch).toBe("")
  expect(changes?.truncated).toBe(true)
})

/** An exec whose buffer cannot hold the patch, like `execFile` past its `maxBuffer`. */
const overflowing: Exec = async (argv) => {
  if (isPatch(argv)) throw new Error("stdout maxBuffer length exceeded")

  return exec(argv)
}

/** An exec whose patch is under the limit in UTF-16 units but over it in UTF-8 bytes. */
const wide: Exec = async (argv) =>
  isPatch(argv) ? "é".repeat(MAX_PATCH_BYTES / 2 + 1) : exec(argv)

test("a patch too large for the exec keeps the file statistics", async () => {
  const changes = await oneFileTurn(overflowing, "kriya-patch-overflow-")

  expect(changes?.files).toEqual(bigFile)
  expect(changes?.chatFiles).toEqual(bigFile)
  expect(changes?.patch).toBe("")
  expect(changes?.truncated).toBe(true)
})

test("a multi-byte patch over the byte limit is truncated", async () => {
  const changes = await oneFileTurn(wide, "kriya-patch-wide-")

  expect(changes?.truncated).toBe(true)
})

test("a restore puts a turn's files back, and undo puts them forward again", async () => {
  const root = sandbox.directory("kriya-restore-")
  const workTree = join(root, "bot-1")
  const place = { gitDir: join(root, ".checkpoints", "bot-1.git"), workTree }
  const read = (path: string) => readFileSync(join(workTree, path), "utf8")

  mkdirSync(workTree, { recursive: true })
  writeFileSync(join(workTree, "a.txt"), "one\n")
  writeFileSync(join(workTree, "gone.txt"), "keep me\n")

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
})

test("status letters count by kind", () => {
  expect(countStatus("M\0a\0A\0b\0D\0c\0T\0d\0", "AMT")).toBe(3)
  expect(countStatus("M\0a\0A\0b\0D\0c\0", "D")).toBe(1)
  expect(countStatus("", "D")).toBe(0)
})

test("numstat with renames and binaries parses", () => {
  const files = parseNumstat(
    ["3\t1\ta.ts", "-\t-\timg.png", "0\t0\t", "old.md", "new.md", ""].join("\0"),
    "M\0a.ts\0A\0img.png\0R100\0old.md\0new.md\0",
  )

  expect(files).toEqual([
    { path: "a.ts", status: "modified", added: 3, removed: 1 },
    { path: "img.png", status: "added", added: 0, removed: 0, binary: true },
    { path: "new.md", oldPath: "old.md", status: "renamed", added: 0, removed: 0 },
  ])
})

test("numstat keeps a path that contains tabs whole", () => {
  const files = parseNumstat("2\t0\ttab\there.txt\0", "A\0tab\there.txt\0")

  expect(files).toEqual([{ path: "tab\there.txt", status: "added", added: 2, removed: 0 }])
})

test("a vex checkpoint keeps its base and revert with legacy wire refs", async () => {
  const root = sandbox.directory("kriya-legacy-ref-")
  const workTree = join(root, "bot-1")
  const place = { gitDir: join(root, ".checkpoints", "bot-1.git"), workTree }
  const read = (path: string) => readFileSync(join(workTree, path), "utf8")

  mkdirSync(workTree, { recursive: true })
  writeFileSync(join(workTree, "a.txt"), "one\n")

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
})

test("a nested repository is named as not covered, by the changes and by a restore", async () => {
  const root = sandbox.directory("vex-checkpoint-nested-")
  const workTree = join(root, "bot-1")
  const place = { gitDir: join(root, ".checkpoints", "bot-1.git"), workTree }

  mkdirSync(workTree)
  renameSync(await sandbox.repository("vex-nested-"), join(workTree, "lib"))
  writeFileSync(join(workTree, "a.txt"), "one\n")

  const before = await beginCheckpoint(exec, place, "7", 1)

  if (!before) throw new Error("no checkpoint")

  writeFileSync(join(workTree, "a.txt"), "two\n")
  writeFileSync(join(workTree, "lib", "a.txt"), "changed inside the nested repository\n")

  const changes = await finishCheckpoint(exec, place, before)

  expect(changes?.uncovered).toEqual(["lib"])

  const restored = await restoreCheckpoint(exec, place, turnRef("7", 1))

  expect(restored.uncovered).toEqual(["lib"])
  expect(readFileSync(join(workTree, "a.txt"), "utf8")).toBe("one\n")
})

test("parseGitlinks finds only gitlink entries", () => {
  const staged = [
    "100644 aaaa 0\ta.txt",
    "160000 bbbb 0\tvendor/lib",
    "120000 cccc 0\tlink",
    "",
  ].join("\0")

  expect(parseGitlinks(staged)).toEqual(["vendor/lib"])
})

/** An exec whose command never finishes. */
const hung: Exec = () => new Promise<string>(() => {})

test("a stopped turn does not wait for its before-capture", async () => {
  const stop = new AbortController()
  const place = { gitDir: "/nowhere.git", workTree: "/nowhere" }
  const pending = beginCheckpoint(hung, place, "7", 1, stop.signal)

  stop.abort()

  expect(await pending).toBeNull()
  expect(await beginCheckpoint(hung, place, "7", 1, undefined, 20)).toBeNull()
})

test("the shadow repository is packed only once loose objects pile up", async () => {
  const calls: string[][] = []
  const fake =
    (count: number): Exec =>
    async (argv) => {
      calls.push(argv)

      return argv.includes("count-objects") ? `count: ${count}\nsize: 1\n` : ""
    }
  const place = { gitDir: "/shadow.git", workTree: "/bot" }

  await collectCheckpointGarbage(fake(10), place)
  expect(calls.some((argv) => argv.includes("gc"))).toBe(false)

  await collectCheckpointGarbage(fake(LOOSE_OBJECT_LIMIT + 1), place)
  expect(calls.at(-1)).toContain("gc")
  expect(looseObjectCount("count: 12\nsize: 4\n")).toBe(12)
})
