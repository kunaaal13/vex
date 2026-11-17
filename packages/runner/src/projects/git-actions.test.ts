import { afterEach, expect, test } from "bun:test"
import { execFile } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

import { newFilePatch, porcelainPaths, runGitAction, untrackedPaths } from "./git-actions"

const run = promisify(execFile)

async function exec(argv: string[]): Promise<string> {
  const [command = "git", ...args] = argv
  const { stdout } = await run(command, args)

  return stdout
}

const made: string[] = []

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test("porcelain paths: one per entry, a rename's old path skipped", () => {
  expect(porcelainPaths(" M a.ts\0?? new.ts\0R  b.ts\0old-b.ts\0")).toEqual([
    "a.ts",
    "new.ts",
    "b.ts",
  ])
  expect(porcelainPaths("")).toEqual([])
})

test("commit takes everything, and the status after it is clean", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kriya-git-"))

  made.push(dir)
  await exec(["git", "-C", dir, "init", "--quiet", "-b", "main"])
  await exec(["git", "-C", dir, "config", "user.name", "t"])
  await exec(["git", "-C", dir, "config", "user.email", "t@t"])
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
