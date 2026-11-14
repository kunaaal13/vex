import { spawn } from "node:child_process"
import { existsSync, rmSync } from "node:fs"
import { join, relative } from "node:path"

import type { Exec } from "@vex/engines/checkpoints"
import { LEGACY_WORKTREES_DIR, WORKTREES_DIR } from "@vex/projects/worktree-names"
import type { EngineEvent } from "@vex/protocol/engine-event"
import type { RunnerWorktree } from "@vex/protocol/runner"
import { errorMessage } from "@vex/shared/errors"

import { childEnvironment } from "./child-env"
import { excludeKriyaFolder } from "./project"

/**
 * A worktree chat's own git worktree in its project: made (with the project's setup command) before
 * the chat's first turn, removed when the user lets an archived chat's worktree go.
 */

/** How long a project's setup command may run before it counts as failed. */
const SETUP_TIMEOUT_MS = 20 * 60_000

/** The most setup output a tool row keeps: its last characters. */
const MAX_SETUP_OUTPUT = 20_000

/**
 * The worktree's folder: `<project>/.vex/worktrees/<slug>`, or the pre-rename
 * `<project>/.kriya/worktrees/<slug>` when that is where this chat's worktree already is.
 *
 * A chat bound before the rename has its worktree at the old path, and its branch is checked out
 * there. Deriving the new path would find no `.git`, try `git worktree add` on a branch that is
 * already checked out, and fail the turn.
 */
export function worktreeFolder(projectDir: string, slug: string): string {
  const legacy = join(projectDir, LEGACY_WORKTREES_DIR, slug)

  if (existsSync(legacy)) return legacy

  return join(projectDir, WORKTREES_DIR, slug)
}

/** How a setup command ended: whether it exited 0, and the end of what it printed. */
interface SetupResult {
  ok: boolean
  output: string
}

/** Runs the project's setup command in `dir` with the user's shell environment. Never throws. */
function runSetup(command: string, dir: string, signal: AbortSignal): Promise<SetupResult> {
  return new Promise((resolve) => {
    let output = ""

    const child = spawn(command, {
      cwd: dir,
      shell: true,
      env: childEnvironment(process.env, {}),
      stdio: ["ignore", "pipe", "pipe"],
    })

    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-MAX_SETUP_OUTPUT)
    }

    const timer = setTimeout(() => child.kill("SIGTERM"), SETUP_TIMEOUT_MS)
    const stop = () => child.kill("SIGTERM")

    signal.addEventListener("abort", stop, { once: true })
    child.stdout.on("data", keep)
    child.stderr.on("data", keep)
    child.on("error", (cause) => {
      clearTimeout(timer)
      resolve({ ok: false, output: errorMessage(cause, "The setup command did not start") })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      resolve({ ok: code === 0, output: output || `Exited with code ${code ?? "unknown"}` })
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
    await exec(["git", "-C", projectDir, "worktree", "remove", "--force", dir]).catch(async () => {
      // Not a worktree git knows any more: remove the folder and let git forget it.
      rmSync(dir, { recursive: true, force: true })
      await exec(["git", "-C", projectDir, "worktree", "prune"]).catch(() => "")
    })
  }

  if (branch === "keep") return { branchDeleted: false }

  const flag = branch === "force" ? "-D" : "-d"

  const branchDeleted = await exec(["git", "-C", projectDir, "branch", flag, worktree.branch]).then(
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
  const dir = worktreeFolder(projectDir, worktree.slug)

  if (existsSync(join(dir, ".git"))) return dir

  await exec(["git", "check-ref-format", "--branch", worktree.branch]).catch(() => {
    throw new Error(`${worktree.branch} is not a valid branch name. Check the project's settings.`)
  })

  await excludeKriyaFolder(exec, projectDir)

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

  if (setup.ok) return dir

  await removeWorktree(exec, projectDir, worktree, existing ? "keep" : "force").catch(() => null)

  throw new Error(
    "The project's setup command failed in the new worktree. Fix it in the project's settings, or try again.",
  )
}
