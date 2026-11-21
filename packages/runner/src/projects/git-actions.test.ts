import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { errorMessage } from "@vex/core/utils/errors"
import type { Exec } from "@vex/engines/checkpoints"
import { GIT_TEST_TIMEOUT_MS, gitSandbox } from "@vex/test-support/git"

import { runProcess } from "../processes/run-command"
import {
  newFilePatch,
  porcelainPaths,
  runGitAction,
  scopedPaths,
  untrackedPaths,
} from "./git-actions"

const sandbox = gitSandbox()

setDefaultTimeout(GIT_TEST_TIMEOUT_MS)
const { exec } = sandbox

afterAll(() => sandbox.close())

/**
 * Real git for a project folder inside a bigger repository, which the sandbox's own exec refuses to
 * write from: the sandbox's identity, no inherited git variables, and no search above its root.
 */
const nestedEnv: Record<string, string> = {}

for (const [name, value] of Object.entries(process.env)) {
  if (!name.startsWith("GIT_") && value !== undefined) nestedEnv[name] = value
}

Object.assign(nestedEnv, {
  HOME: join(sandbox.root, "home"),
  GIT_CONFIG_GLOBAL: join(sandbox.root, "home", ".gitconfig"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CEILING_DIRECTORIES: sandbox.root,
  GIT_TERMINAL_PROMPT: "0",
})

const nestedExec: Exec = (argv, limit) => runProcess(argv, { ...limit, env: nestedEnv })

test("porcelain paths: one per entry, a rename's old path skipped", () => {
  expect(porcelainPaths(" M a.ts\0?? new.ts\0R  b.ts\0old-b.ts\0")).toEqual([
    "a.ts",
    "new.ts",
    "b.ts",
  ])
  expect(porcelainPaths("")).toEqual([])
})

test("commit takes everything, and the status after it is clean", async () => {
  const dir = sandbox.directory("kriya-git-")

  await exec(["git", "-C", dir, "init", "--quiet"])
  writeFileSync(join(dir, "a.txt"), "a\n")

  const before = await runGitAction(exec, dir, { kind: "status" })

  expect(before.status.files).toEqual(["a.txt"])
  expect(before.status.branch).toBe("main")
  expect(before.status.remote).toBe(false)

  const after = await runGitAction(exec, dir, { kind: "commit", message: "feat: add a" })

  expect(after.status.files).toEqual([])
  expect(await exec(["git", "-C", dir, "log", "--format=%s"])).toBe("feat: add a\n")
})

test("untrackedPaths lists only new files", () => {
  expect(untrackedPaths(" M a.ts\0?? todo/index.html\0?? todo/src/main.ts\0")).toEqual([
    "todo/index.html",
    "todo/src/main.ts",
  ])
})

test("newFilePatch shows a new file as added lines", () => {
  expect(newFilePatch("todo/a.ts", "one\ntwo\n")).toBe(
    "diff --git a/todo/a.ts b/todo/a.ts\nnew file\n+++ b/todo/a.ts\n+one\n+two",
  )
})

test("a project folder inside a bigger repository shows and commits only its own files", async () => {
  const top = await sandbox.repository("vex-git-nested-")
  const dir = join(top, "app")

  mkdirSync(dir)
  writeFileSync(join(dir, "inside.txt"), "in\n")
  writeFileSync(join(top, "outside.txt"), "out\n")

  const before = await runGitAction(nestedExec, dir, { kind: "status" })

  expect(before.status.files).toEqual(["inside.txt"])

  await runGitAction(nestedExec, dir, { kind: "commit", message: "feat: inside" })

  const committed = await nestedExec(["git", "-C", top, "show", "--name-only", "--format=", "HEAD"])

  expect(committed.trim()).toBe("app/inside.txt")
  expect(await nestedExec(["git", "-C", top, "status", "--porcelain"])).toBe("?? outside.txt\n")
})

test("a push from a nested project folder is refused when it would publish outside work", async () => {
  const top = await sandbox.repository("vex-git-nested-push-")
  const dir = join(top, "app")

  mkdirSync(dir)
  writeFileSync(join(top, "outside.txt"), "out\n")
  await exec(["git", "-C", top, "add", "outside.txt"])
  await exec(["git", "-C", top, "commit", "--quiet", "-m", "outside"])

  const refusal = await runGitAction(nestedExec, dir, { kind: "push" }).then(
    () => null,
    (cause) => errorMessage(cause, "unknown"),
  )

  expect(refusal).toContain("outside the project folder")
})

test("scopedPaths keeps the folder's paths, relative to it", () => {
  expect(scopedPaths(["app/a.ts", "b.ts", "app/x/c.ts"], "app/")).toEqual(["a.ts", "x/c.ts"])
  expect(scopedPaths(["a.ts"], "")).toEqual(["a.ts"])
})
