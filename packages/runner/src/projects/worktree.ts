import { spawn } from "node:child_process"
import { existsSync, lstatSync, realpathSync, rmSync } from "node:fs"
import { join, relative, resolve, sep } from "node:path"

import type { EngineEvent } from "@vex/core/engines/events"
import {
  LEGACY_WORKTREES_DIR,
  WORKTREE_SLUG,
  WORKTREES_DIR,
} from "@vex/core/projects/worktree-names"
import type { RunnerWorktree } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import type { Exec } from "@vex/engines/checkpoints"

import { childEnvironment } from "../processes/child-env"
import { excludeVexFolder } from "./project"

/**
 * A worktree chat's own git worktree in its project: made (with the project's setup command) before
 * the chat's first turn, removed when the user lets an archived chat's worktree go.
 */

/** How long a project's setup command may run before it counts as failed. */
const SETUP_TIMEOUT_MS = 20 * 60_000

/** How long a setup command gets to exit after SIGTERM before it is force-killed. */
const FORCE_KILL_GRACE_MS = 2_000

/** The most setup output a tool row keeps: its last characters. */
const MAX_SETUP_OUTPUT = 20_000

function assertSafeWorktreePath(projectDir: string, dir: string): void {
  let folder = projectDir

  for (const part of relative(projectDir, dir).split(sep)) {
    folder = join(folder, part)
    const entry = lstatSync(folder, { throwIfNoEntry: false })

    if (!entry) break

    if (!entry.isDirectory()) throw new Error("Refused an unsafe worktree folder")
  }
}

/**
 * The worktree's folder: `<project>/.vex/worktrees/<slug>`, or the pre-rename
 * `<project>/.kriya/worktrees/<slug>` when that is where this chat's worktree already is.
 *
 * A chat bound before the rename has its worktree at the old path, and its branch is checked out
 * there. Deriving the new path would find no `.git`, try `git worktree add` on a branch that is
 * already checked out, and fail the turn.
 */
export function worktreeFolder(projectDir: string, slug: string): string {
  if (!WORKTREE_SLUG.test(slug)) throw new Error("Refused an unsafe worktree folder")

  const legacy = join(projectDir, LEGACY_WORKTREES_DIR, slug)
  const dir = existsSync(legacy) ? legacy : join(projectDir, WORKTREES_DIR, slug)

  assertSafeWorktreePath(projectDir, dir)

  return dir
}

/** How a setup command ended: whether it exited 0, and the end of what it printed. */
interface SetupResult {
  ok: boolean
  output: string
}

/** Runs the project's setup command in `dir` with the user's shell environment. Never throws. */
function runSetup(command: string, dir: string, signal: AbortSignal): Promise<SetupResult> {
  if (signal.aborted) return Promise.resolve({ ok: false, output: "Setup was cancelled." })

  return new Promise((settle) => {
    let output = ""
    let stopReason: "cancelled" | "timed out" | undefined
    let forceKill: ReturnType<typeof setTimeout> | undefined

    const child = spawn(command, {
      cwd: dir,
      shell: true,
      detached: process.platform !== "win32",
      env: childEnvironment(process.env, {}),
      stdio: ["ignore", "pipe", "pipe"],
    })

    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-MAX_SETUP_OUTPUT)
    }

    /** Sends a signal to the setup command's whole process tree. */
    const killTree = (signalName: "SIGTERM" | "SIGKILL") => {
      if (process.platform === "win32" && child.pid) {
        const args = ["/pid", String(child.pid), "/t"]

        if (signalName === "SIGKILL") args.push("/f")

        const taskkill = spawn("taskkill.exe", args, {
          stdio: "ignore",
          windowsHide: true,
        })

        taskkill.on("error", () => child.kill(signalName))
        taskkill.on("close", (code) => {
          if (code !== 0) child.kill(signalName)
        })

        return
      }

      if (process.platform !== "win32" && child.pid) {
        try {
          process.kill(-child.pid, signalName)

          return
        } catch {
          // The process group may already have exited.
        }
      }

      child.kill(signalName)
    }

    const stop = (reason: "cancelled" | "timed out") => {
      if (stopReason) return

      stopReason = reason
      killTree("SIGTERM")
      forceKill = setTimeout(() => killTree("SIGKILL"), FORCE_KILL_GRACE_MS)
    }
    const onAbort = () => stop("cancelled")
    const timer = setTimeout(() => stop("timed out"), SETUP_TIMEOUT_MS)

    signal.addEventListener("abort", onAbort, { once: true })

    if (signal.aborted) onAbort()

    child.stdout.on("data", keep)
    child.stderr.on("data", keep)

    const cleanup = (keepForceKill = false) => {
      clearTimeout(timer)

      if (forceKill && !keepForceKill) clearTimeout(forceKill)

      signal.removeEventListener("abort", onAbort)
    }

    child.on("error", (cause) => {
      cleanup()
      settle({ ok: false, output: errorMessage(cause, "The setup command did not start") })
    })
    child.on("close", (code) => {
      if (stopReason) {
        // The parent may have exited on SIGTERM while descendants ignored it. Leave the pending
        // force-kill to end the whole group, and settle now instead of waiting for that escalation.
        cleanup(true)
        settle({
          ok: false,
          output: stopReason === "cancelled" ? "Setup was cancelled." : "Setup timed out.",
        })

        return
      }

      cleanup()
      settle({ ok: code === 0, output: output || `Exited with code ${code ?? "unknown"}` })
    })
  })
}

/** Removes a worktree folder (and the branch, when asked); `force` deletes even an unmerged one. */
export async function removeWorktree(
  exec: Exec,
  projectDir: string,
  worktree: Pick<RunnerWorktree, "slug" | "branch">,
  branch: "keep" | "if-merged" | "force",
): Promise<{ branchDeleted: boolean }> {
  const dir = worktreeFolder(projectDir, worktree.slug)

  if (existsSync(dir)) {
    await exec(["git", "-C", projectDir, "worktree", "remove", "--force", dir]).catch(
      async (cause) => {
        const listed = await exec([
          "git",
          "-C",
          projectDir,
          "worktree",
          "list",
          "--porcelain",
          "-z",
        ]).catch(() => null)

        if (listed === null) throw cause

        // -z leaves paths unquoted and NUL-terminates each field; a `worktree <path>` field opens an entry.
        const registered = listed
          .split("\0")
          .flatMap((field) =>
            field.startsWith("worktree ") ? [resolve(field.slice("worktree ".length))] : [],
          )

        // The folder may still be registered even when its branch was switched or detached.
        // git reports canonical paths, so resolve the folder's real path before comparing.
        if (registered.includes(resolve(realpathSync(dir)))) throw cause

        // Git no longer knows this folder: remove the leftover, then let git forget it.
        assertSafeWorktreePath(projectDir, dir)
        const entry = lstatSync(dir, { throwIfNoEntry: false })

        if (!entry?.isDirectory()) throw new Error("Refused an unsafe worktree folder")

        rmSync(dir, { recursive: true, force: true })
        await exec(["git", "-C", projectDir, "worktree", "prune"]).catch(() => "")
      },
    )
  }

  if (branch === "keep") return { branchDeleted: false }

  const flag = branch === "force" ? "-D" : "-d"
  // A name git would not take (one starting with `-` reads as a flag) is never passed on.
  const valid = await exec(["git", "check-ref-format", "--branch", worktree.branch]).then(
    () => true,
    () => false,
  )

  if (!valid) return { branchDeleted: false }

  const branchDeleted = await exec([
    "git",
    "-C",
    projectDir,
    "branch",
    flag,
    "--",
    worktree.branch,
  ]).then(
    () => true,
    () => false,
  )

  return { branchDeleted }
}

/**
 * Makes the chat's worktree unless it is there already: `git worktree add` on a new branch (or the
 * chat's branch, if it is still there) from the project's current commit, then the project's
 * setup command. Each step is a tool row in the chat. A failed setup removes the new worktree
 * again, so trying again starts clean. Returns the worktree's folder; throws with the words to
 * show the user.
 */
export async function ensureWorktree(
  exec: Exec,
  projectDir: string,
  worktree: RunnerWorktree,
  event: (event: EngineEvent) => void,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted()
  const dir = worktreeFolder(projectDir, worktree.slug)

  if (existsSync(join(dir, ".git"))) return dir

  await exec(["git", "check-ref-format", "--branch", worktree.branch]).catch(() => {
    throw new Error(`${worktree.branch} is not a valid branch name. Check the project's settings.`)
  })

  await excludeVexFolder(exec, projectDir)

  const existing = await exec([
    "git",
    "-C",
    projectDir,
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/heads/${worktree.branch}`,
  ]).then(
    () => true,
    () => false,
  )

  // The folder `worktreeFolder` resolved, as git wants it: relative to the project.
  const target = relative(projectDir, dir)
  const args = existing ? [target, worktree.branch] : ["-b", worktree.branch, target]
  const callId = `kriya-worktree-${worktree.slug}`

  signal.throwIfAborted()

  event({
    type: "tool_start",
    callId,
    name: "Preparing worktree",
    kind: "execute",
    input: { command: `git worktree add ${args.join(" ")}` },
  })

  try {
    const output = await exec(["git", "-C", projectDir, "worktree", "add", ...args])

    event({ type: "tool_end", callId, ok: true, output: output.trim() || `Created ${target}` })
  } catch (cause) {
    const reason = errorMessage(cause, "git worktree add failed")

    event({ type: "tool_end", callId, ok: false, output: reason })

    throw new Error(`Could not make this chat's worktree. ${reason}`, { cause })
  }

  if (signal.aborted) {
    await removeWorktree(exec, projectDir, worktree, existing ? "keep" : "force").catch(() => null)
    signal.throwIfAborted()
  }

  if (!worktree.setupCommand) return dir

  const setupId = `${callId}-setup`

  event({
    type: "tool_start",
    callId: setupId,
    name: "Running the project's setup",
    kind: "execute",
    input: { command: worktree.setupCommand },
  })

  const setup = await runSetup(worktree.setupCommand, dir, signal)

  event({ type: "tool_end", callId: setupId, ok: setup.ok, output: setup.output })

  if (setup.ok) {
    signal.throwIfAborted()

    return dir
  }

  await removeWorktree(exec, projectDir, worktree, existing ? "keep" : "force").catch(() => null)

  signal.throwIfAborted()

  throw new Error(
    "The project's setup command failed in the new worktree. Fix it in the project's settings, or try again.",
  )
}
