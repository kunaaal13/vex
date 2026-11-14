import { afterEach, expect, test } from "bun:test"
import { execFile } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import { errorMessage } from "@kriyabot/shared/errors"

import { ensureWorktree, removeWorktree, worktreeFolder } from "./worktree"

const run = promisify(execFile)

/** Plain `git` and friends, as the runner runs them for checkpoints. */
async function exec(argv: string[]): Promise<string> {
  const [command = "git", ...args] = argv
  const { stdout } = await run(command, args)

  return stdout
}

const made: string[] = []

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A repository with one commit. */
async function repo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "kriya-worktree-"))

  made.push(dir)
  writeFileSync(join(dir, "a.txt"), "a\n")
  await exec(["git", "-C", dir, "init", "--quiet", "-b", "main"])
  await exec(["git", "-C", dir, "add", "."])
  await exec(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a"])

  return dir
}

test("a chat's worktree is made once, with its setup, then removed with its merged branch", async () => {
  const project = await repo()
  const events: EngineEvent[] = []
  const worktree = { slug: "ada-1-2", branch: "kriya/ada-1-2", setupCommand: "echo ready > s.txt" }

  const dir = await ensureWorktree(
    exec,
    project,
    worktree,
    (event) => events.push(event),
    new AbortController().signal,
  )

  expect(dir).toBe(worktreeFolder(project, "ada-1-2"))
  expect(readFileSync(join(dir, "s.txt"), "utf8")).toBe("ready\n")
  expect(readFileSync(join(project, ".git", "info", "exclude"), "utf8")).toContain(".kriya/")
  expect(events.map((event) => event.type)).toEqual([
    "tool_start",
    "tool_end",
    "tool_start",
    "tool_end",
  ])

  // Already there: nothing runs again.
  await ensureWorktree(
    exec,
    project,
    worktree,
    (event) => events.push(event),
    new AbortController().signal,
  )
  expect(events).toHaveLength(4)

  expect(await removeWorktree(exec, project, worktree, "if-merged")).toEqual({
    branchDeleted: true,
  })
  expect(existsSync(dir)).toBe(false)
})

test("a failed setup removes the new worktree and fails", async () => {
  const project = await repo()
  const worktree = { slug: "ada-1-3", branch: "kriya/ada-1-3", setupCommand: "exit 3" }

  const pending = ensureWorktree(
    exec,
    project,
    worktree,
    () => undefined,
    new AbortController().signal,
  )

  const failure = await pending.then(
    () => "",
    (cause: unknown) => errorMessage(cause, ""),
  )

  expect(failure).toContain("setup command failed")
  expect(existsSync(worktreeFolder(project, "ada-1-3"))).toBe(false)

  const branchGone = await exec([
    "git",
    "-C",
    project,
    "rev-parse",
    "--verify",
    "--quiet",
    "kriya/ada-1-3",
  ]).then(
    () => false,
    () => true,
  )

  expect(branchGone).toBe(true)
})
