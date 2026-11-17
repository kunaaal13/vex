import { execFile } from "node:child_process"
import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import { isAbsolute, join, relative, sep } from "node:path"
import { promisify } from "node:util"

import type { GitAction, GitResult, GitStatus } from "@vex/core/projects/schema"
import { errorMessage } from "@vex/core/utils/errors"
import type { Exec } from "@vex/engines/checkpoints"

import { childEnvironment } from "../processes/child-env"
import { parsePrView, PR_VIEW_FIELDS } from "./pr-view"
import { currentBranch } from "./project"

const execFileAsync = promisify(execFile)

/**
 * The Changes drawer's git actions in a project chat's folder: status, commit everything, push the
 * branch, and open a pull request with the GitHub CLI. The user clicks each one, so none asks for
 * approval; the runner only ever runs them in the folder the hub named and it checked.
 */

/** The most diff a status carries, for writing a commit message. */
const MAX_STATUS_PATCH = 40_000

/** A GitHub pull request link in `gh`'s output. */
const PR_URL = /https:\/\/\S+\/pull\/\d+/

/** Paths in `git status --porcelain=v1 -z` output; a rename's old path is skipped. Pure. */
export function porcelainPaths(porcelain: string): string[] {
  const entries = porcelain.split("\0")
  const paths: string[] = []

  for (let at = 0; at < entries.length; at++) {
    const entry = entries[at] ?? ""

    if (entry.length < 4) continue

    paths.push(entry.slice(3))

    // A rename or copy is followed by its old path.
    if (entry.startsWith("R") || entry.startsWith("C")) at++
  }

  return paths
}

/** New files in `git status --porcelain=v1 -z` output (`??`), which `git diff HEAD` leaves out. Pure. */
export function untrackedPaths(porcelain: string): string[] {
  return porcelain.split("\0").flatMap((entry) => (entry.startsWith("?? ") ? [entry.slice(3)] : []))
}

/** A new file as a diff of added lines, so a commit message can describe it. Pure. */
export function newFilePatch(path: string, text: string): string {
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n")

  return [
    `diff --git a/${path} b/${path}`,
    "new file",
    `+++ b/${path}`,
    ...lines.map((line) => `+${line}`),
  ].join("\n")
}

/** The biggest new file whose text goes into the status patch. */
const MAX_NEW_FILE = 20_000
const MAX_NEW_FILE_BYTES = MAX_NEW_FILE * 4

/** New files' text as added-line diffs, within `budget` characters; binary and large files skipped. */
async function untrackedPatch(
  dir: string,
  paths: readonly string[],
  budget: number,
): Promise<string> {
  const parts: string[] = []
  let left = budget
  const root = await realpath(dir)

  for (const path of paths) {
    if (left <= 0) break

    const file = join(dir, path)
    const entry = await lstat(file).catch(() => null)

    if (!entry?.isFile() || entry.nlink !== 1 || entry.size > MAX_NEW_FILE_BYTES) continue

    const resolved = await realpath(file).catch(() => null)

    if (!resolved) continue

    const inside = relative(root, resolved)

    if (!inside || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) continue

    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    const handle = await open(file, flags).catch(() => null)

    if (!handle) continue

    let text: string | null = null

    try {
      const opened = await handle.stat()

      if (
        opened.isFile() &&
        opened.nlink === 1 &&
        opened.dev === entry.dev &&
        opened.ino === entry.ino &&
        opened.size <= MAX_NEW_FILE_BYTES
      ) {
        const bytes = Buffer.alloc(MAX_NEW_FILE_BYTES + 1)
        let bytesRead = 0

        while (bytesRead < bytes.length) {
          const read = await handle.read(bytes, bytesRead, bytes.length - bytesRead, bytesRead)

          if (read.bytesRead === 0) break

          bytesRead += read.bytesRead
        }

        if (bytesRead <= MAX_NEW_FILE_BYTES) text = bytes.subarray(0, bytesRead).toString("utf8")
      }
    } catch {
      // A file can disappear or become unreadable while git status runs.
    } finally {
      await handle.close()
    }

    if (text === null || text.length > MAX_NEW_FILE || text.includes("\0")) continue

    const part = newFilePatch(path, text)

    parts.push(part)
    left -= part.length
  }

  return parts.join("\n")
}

/** Runs the GitHub CLI in `dir` with the user's environment; its stdout, or a rejection. */
async function gh(dir: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("gh", [...args], {
    cwd: dir,
    env: childEnvironment(process.env, { GH_PROMPT_DISABLED: "1" }),
    maxBuffer: 4 * 1024 * 1024,
  })

  return stdout
}

/** `git … ` in `dir`. */
const inDir = (dir: string, args: readonly string[]) => ["git", "-C", dir, ...args]

/** The output of a command that may fail, or `fallback` when it does. */
async function orElse(exec: Exec, argv: string[], fallback: string): Promise<string> {
  return exec(argv).then(
    (out) => out.trim(),
    () => fallback,
  )
}

/** The remote to push to: `origin` when there is one, else the first; null without any. */
async function pushRemote(exec: Exec, dir: string): Promise<string | null> {
  const remotes = (await orElse(exec, inDir(dir, ["remote"]), "")).split("\n").filter(Boolean)

  return remotes.includes("origin") ? "origin" : (remotes[0] ?? null)
}

/** Where the folder's git stands: branch, upstream, what is not committed, and what can be done. */
export async function gitStatus(exec: Exec, dir: string): Promise<GitStatus> {
  const branch = await currentBranch(exec, dir)
  const upstream = await orElse(
    exec,
    inDir(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]),
    "",
  )

  const counts = upstream
    ? await orElse(exec, inDir(dir, ["rev-list", "--left-right", "--count", "@{u}...HEAD"]), "")
    : ""

  const [behind = 0, ahead = 0] = counts.split(/\s+/).map((count) => Number(count) || 0)
  const porcelain = await exec(
    inDir(dir, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
  )
  const tracked = await orElse(
    exec,
    inDir(dir, ["diff", "HEAD", "--no-color", "--no-ext-diff"]),
    "",
  )
  const added = await untrackedPatch(
    dir,
    untrackedPaths(porcelain),
    MAX_STATUS_PATCH - tracked.length,
  )
  const diff = [tracked, added].filter(Boolean).join("\n")
  const branches = (
    await orElse(exec, inDir(dir, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]), "")
  )
    .split("\n")
    .filter(Boolean)
  const hasGh = await gh(dir, ["--version"]).then(
    () => true,
    () => false,
  )

  // A branch never pushed has no pull request; asking `gh` costs a network call, so only then.
  const pullRequest =
    hasGh && upstream && branch
      ? await gh(dir, ["pr", "view", "--json", PR_VIEW_FIELDS]).then(parsePrView, () => null)
      : null

  return {
    branch,
    upstream: upstream || null,
    ahead,
    behind,
    files: porcelainPaths(porcelain),
    patch: diff.slice(0, MAX_STATUS_PATCH),
    remote: (await pushRemote(exec, dir)) !== null,
    gh: hasGh,
    branches,
    pullRequest,
  }
}

/** Pushes the checked-out branch, setting its upstream; says where it went. */
async function push(exec: Exec, dir: string): Promise<string> {
  const remote = await pushRemote(exec, dir)
  const branch = await currentBranch(exec, dir)

  if (!remote) throw new Error("This repository has no remote to push to. Add one, then push.")

  if (!branch) throw new Error("No branch is checked out here, so there is nothing to push.")

  // No terminal to type a password into: fail at once instead of waiting for one.
  await exec([
    "env",
    "GIT_TERMINAL_PROMPT=0",
    ...inDir(dir, ["push", "--set-upstream", remote, "HEAD"]),
  ])

  return `Pushed ${branch} to ${remote}.`
}

/** Opens a pull request for the branch (pushing it first), or finds the one already open. */
async function openPr(exec: Exec, dir: string): Promise<{ output: string; url: string | null }> {
  const pushed = await push(exec, dir)

  try {
    const out = await gh(dir, ["pr", "create", "--fill"])

    return { output: `${pushed} Opened a pull request.`, url: PR_URL.exec(out)?.[0] ?? null }
  } catch (cause) {
    const message = errorMessage(cause, "gh pr create failed")
    const existing = PR_URL.exec(message)?.[0] ?? null

    if (existing) return { output: `${pushed} A pull request is already open.`, url: existing }

    throw new Error(`Could not open a pull request. ${message}`, { cause })
  }
}

/** Runs one git action in `dir` and reports the state after it. Throws with words to show. */
export async function runGitAction(exec: Exec, dir: string, action: GitAction): Promise<GitResult> {
  let output = ""
  let url: string | null = null

  switch (action.kind) {
    case "status": {
      break
    }

    case "commit": {
      await exec(inDir(dir, ["add", "--all"]))
      output = await exec(inDir(dir, ["commit", "--quiet", "--message", action.message])).then(
        (out) => out.trim() || "Committed.",
      )
      break
    }

    case "push": {
      output = await push(exec, dir)
      break
    }

    case "pr": {
      const opened = await openPr(exec, dir)

      output = opened.output
      url = opened.url
      break
    }

    case "switch": {
      // `check-ref-format` refuses names git would not take, before anything changes.
      await exec(inDir(dir, ["check-ref-format", "--branch", action.branch]))
      await exec(
        inDir(dir, action.create ? ["switch", "-c", action.branch] : ["switch", action.branch]),
      )
      output = action.create
        ? `Made and switched to ${action.branch}.`
        : `Switched to ${action.branch}.`
      break
    }
  }

  return { status: await gitStatus(exec, dir), output, url }
}
