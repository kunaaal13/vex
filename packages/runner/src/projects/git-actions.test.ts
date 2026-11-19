import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"

import { GIT_TEST_TIMEOUT_MS, gitSandbox } from "@vex/test-support/git"

import { newFilePatch, porcelainPaths, runGitAction, untrackedPaths } from "./git-actions"

const sandbox = gitSandbox()

setDefaultTimeout(GIT_TEST_TIMEOUT_MS)
const { exec } = sandbox

afterAll(() => sandbox.close())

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
