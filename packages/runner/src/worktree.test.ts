import { afterEach, expect, test } from "bun:test"
import { execFile } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

import type { EngineEvent } from "@vex/core/protocol/engine-event"
import { errorMessage } from "@vex/core/shared/errors"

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

test.skipIf(process.platform === "win32")(
  "setup that ignores SIGTERM is force-killed after the grace period",
  async () => {
    const project = await repo()
    const worktree = {
      slug: "ada-stubborn",
      branch: "kriya/ada-stubborn",
      setupCommand: "trap '' TERM INT; echo ready > ready.txt; while :; do sleep 1; done",
    }
    const controller = new AbortController()

    const pending = ensureWorktree(exec, project, worktree, () => undefined, controller.signal)
    const dir = worktreeFolder(project, worktree.slug)

    const started = Date.now()

    while (!existsSync(join(dir, "ready.txt")) && Date.now() - started < 5_000) {
      await Bun.sleep(20)
    }

    expect(existsSync(join(dir, "ready.txt"))).toBe(true)

    controller.abort()
    const stopped = Date.now()

    const outcome = await new Promise<string>((resolve) => {
      const guard = setTimeout(() => resolve("hung"), 10_000)

      pending.then(
        () => {
          clearTimeout(guard)
          resolve("settled")
        },
        (cause: unknown) => {
          clearTimeout(guard)
          resolve(errorMessage(cause, "settled"))
        },
      )
    })

    expect(outcome).not.toBe("hung")
    expect(Date.now() - stopped).toBeLessThan(8_000)
  },
  20_000,
)

test.skipIf(process.platform === "win32")(
  "a setup that exits 0 after a stop is not reported as successful",
  async () => {
    const project = await repo()
    const worktree = {
      slug: "ada-graceful",
      branch: "kriya/ada-graceful",
      setupCommand: "trap 'exit 0' TERM INT; echo ready > ready.txt; while :; do sleep 1; done",
    }
    const controller = new AbortController()
    const events: EngineEvent[] = []

    const pending = ensureWorktree(
      exec,
      project,
      worktree,
      (event) => events.push(event),
      controller.signal,
    )
    const dir = worktreeFolder(project, worktree.slug)

    const started = Date.now()

    while (!existsSync(join(dir, "ready.txt")) && Date.now() - started < 5_000) {
      await Bun.sleep(20)
    }

    expect(existsSync(join(dir, "ready.txt"))).toBe(true)

    controller.abort()

    const outcome = await pending.then(
      () => "ok",
      () => "failed",
    )

    expect(outcome).toBe("failed")

    const setup = events.find(
      (event) => event.type === "tool_end" && event.callId.endsWith("-setup"),
    )

    expect(setup && "ok" in setup && setup.ok).toBe(false)
    expect(setup && "output" in setup ? setup.output : "").toContain("cancelled")
  },
  20_000,
)

test.skipIf(process.platform === "win32")(
  "a stopped setup force-kills a descendant that ignored SIGTERM after its parent exits",
  async () => {
    const project = await repo()
    const worktree = {
      slug: "ada-descendant",
      branch: "kriya/ada-descendant",
      // The parent exits on TERM; the background child ignores it and holds no stdio pipes,
      // so the shell closes while the descendant is still alive.
      setupCommand:
        "trap 'exit 0' TERM INT; (trap '' TERM INT; while :; do sleep 1; done) >/dev/null 2>&1 & echo $! > child.pid; echo ready > ready.txt; while :; do sleep 1; done",
    }
    const controller = new AbortController()

    const pending = ensureWorktree(exec, project, worktree, () => undefined, controller.signal)
    const dir = worktreeFolder(project, worktree.slug)

    const started = Date.now()

    while (!existsSync(join(dir, "ready.txt")) && Date.now() - started < 5_000) {
      await Bun.sleep(20)
    }

    expect(existsSync(join(dir, "ready.txt"))).toBe(true)

    const childPid = Number(readFileSync(join(dir, "child.pid"), "utf8").trim())

    controller.abort()
    await pending.catch(() => undefined)

    // The close settles before the escalation, which must still kill the surviving descendant.
    const deadline = Date.now() + 5_000

    let alive = true

    while (alive && Date.now() < deadline) {
      try {
        process.kill(childPid, 0)

        await Bun.sleep(50)
      } catch {
        alive = false
      }
    }

    try {
      expect(alive).toBe(false)
    } finally {
      try {
        process.kill(childPid, "SIGKILL")
      } catch {
        // Already gone.
      }
    }
  },
  20_000,
)

test("a locked worktree keeps its folder and git's refusal", async () => {
  const project = await repo()
  const worktree = { slug: "ada-locked", branch: "kriya/ada-locked" }

  const dir = await ensureWorktree(
    exec,
    project,
    { ...worktree, setupCommand: null },
    () => undefined,
    new AbortController().signal,
  )

  await exec(["git", "-C", project, "worktree", "lock", dir])

  const failure = await removeWorktree(exec, project, worktree, "keep").then(
    () => "",
    (cause: unknown) => errorMessage(cause, ""),
  )

  expect(failure).toContain("locked")
  expect(existsSync(dir)).toBe(true)
})

test("a registered worktree keeps its folder after its branch is detached", async () => {
  const project = await repo()
  const worktree = { slug: "ada-detached", branch: "kriya/ada-detached" }

  const dir = await ensureWorktree(
    exec,
    project,
    { ...worktree, setupCommand: null },
    () => undefined,
    new AbortController().signal,
  )

  // HEAD no longer sits on the stored branch, so a branch-ref check would miss this worktree.
  await exec(["git", "-C", dir, "checkout", "--detach", "HEAD"])
  await exec(["git", "-C", project, "worktree", "lock", dir])

  const listed = await exec(["git", "-C", project, "worktree", "list", "--porcelain"])

  expect(listed).not.toContain(`branch refs/heads/${worktree.branch}`)

  const failure = await removeWorktree(exec, project, worktree, "keep").then(
    () => "",
    (cause: unknown) => errorMessage(cause, ""),
  )

  expect(failure).toContain("locked")
  expect(existsSync(dir)).toBe(true)
})

test("a folder git no longer lists as a worktree is removed", async () => {
  const project = await repo()
  const worktree = { slug: "ada-orphan", branch: "kriya/ada-orphan" }
  const dir = worktreeFolder(project, worktree.slug)

  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "leftover.txt"), "leftover\n")

  expect(await removeWorktree(exec, project, worktree, "keep")).toEqual({ branchDeleted: false })
  expect(existsSync(dir)).toBe(false)
})
