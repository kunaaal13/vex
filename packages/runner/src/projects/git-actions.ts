import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import { isAbsolute, join, relative, sep } from "node:path"

import type { GitAction, GitResult, GitStatus } from "@vex/core/projects/schema"
import { errorMessage } from "@vex/core/utils/errors"
import type { Exec } from "@vex/engines/checkpoints"

import { childEnvironment } from "../processes/child-env"
import { NETWORK_TIMEOUT_MS, runProcess } from "../processes/run-command"
import { parsePrView, PR_VIEW_FIELDS } from "./pr-view"
import { currentBranch } from "./project"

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

/**
 * Runs the GitHub CLI in `dir` with the user's environment; its stdout, or a rejection. It talks
 * to GitHub, so it gets the network deadline, and its whole tree is stopped when that passes.
 */
async function gh(dir: string, args: readonly string[]): Promise<string> {
  return runProcess(["gh", ...args], {
    cwd: dir,
    env: childEnvironment(process.env, { GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" }),
    maxBuffer: 4 * 1024 * 1024,
    timeoutMs: NETWORK_TIMEOUT_MS,
  })
}

/** `git … ` in `dir`. */
const inDir = (dir: string, args: readonly string[]) => ["git", "-C", dir, ...args]

/**
 * Where a folder sits in its repository: `prefix` is its path from the repository's top with a
 * trailing slash (empty at the top), and `pathspec` limits a command to the folder, so a project
 * folder inside a bigger repository never stages, shows or commits the files around it.
 */
interface FolderScope {
  prefix: string
  pathspec: string[]
}

/** The folder's place in its repository; refuses when git cannot say where it is. */
async function folderScope(exec: Exec, dir: string): Promise<FolderScope> {
  const top = (await exec(inDir(dir, ["rev-parse", "--show-toplevel"]))).trim()
  const [realTop, realDir] = await Promise.all([realpath(top), realpath(dir)])

  if (realTop === realDir) return { prefix: "", pathspec: [] }

  const prefix = (await exec(inDir(dir, ["rev-parse", "--show-prefix"]))).trim()

  if (!prefix) throw new Error("Could not tell where this folder is in its Git repository.")

  return { prefix, pathspec: ["--", "."] }
}

/** Porcelain paths made relative to the folder; anything outside it is left out. Pure. */
export function scopedPaths(paths: readonly string[], prefix: string): string[] {
  return paths.flatMap((path) => (path.startsWith(prefix) ? [path.slice(prefix.length)] : []))
}

/**
 * Refuses to push from a folder inside a bigger repository when the branch carries commits, not
 * yet on any remote, that change files outside the folder: pushing would publish work the
 * Changes drawer never showed.
 */
async function assertPushStaysInFolder(exec: Exec, dir: string, scope: FolderScope) {
  if (!scope.prefix) return

  const outside = await exec(
    inDir(dir, [
      "log",
      "--format=",
      "--name-only",
      "HEAD",
      "--not",
      "--remotes",
      "--",
      ":/",
      `:(top,exclude)${scope.prefix}`,
    ]),
  ).catch(() => {
    throw new Error("Could not check what this push would publish. Push the branch with Git.")
  })

  if (outside.trim()) {
    throw new Error(
      "This branch has unpushed commits that change files outside the project folder. Push it with Git.",
    )
  }
}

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
  const scope = await folderScope(exec, dir)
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
    inDir(dir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", ...scope.pathspec]),
  )
  // `--relative` keeps the diff to this folder, with its paths from here.
  const tracked = await orElse(
    exec,
    inDir(dir, ["diff", "HEAD", "--relative", "--no-color", "--no-ext-diff"]),
    "",
  )
  const added = await untrackedPatch(
    dir,
    scopedPaths(untrackedPaths(porcelain), scope.prefix),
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
    files: scopedPaths(porcelainPaths(porcelain), scope.prefix),
    patch: diff.slice(0, MAX_STATUS_PATCH),
    remote: (await pushRemote(exec, dir)) !== null,
    gh: hasGh,
    branches,
    pullRequest,
  }
}

/** Resolves one branch push without changing an existing upstream. */
async function pushDestination(exec: Exec, dir: string) {
  const branch = await currentBranch(exec, dir)

  if (!branch) throw new Error("No branch is checked out here, so there is nothing to push.")

  const config = (key: string) => orElse(exec, inDir(dir, ["config", "--get", key]), "")
  const upstream = await orElse(exec, inDir(dir, ["rev-parse", "--abbrev-ref", "@{u}"]), "")
  const configured = await config(`branch.${branch}.pushRemote`)
  const defaultRemote = await config("remote.pushDefault")
  const branchRemote = await config(`branch.${branch}.remote`)
  const merge = await config(`branch.${branch}.merge`)
  const remotes = (await orElse(exec, inDir(dir, ["remote"]), "")).split("\n").filter(Boolean)
  const fallback = remotes.includes("origin") ? "origin" : remotes[0]
  const remote =
    configured ||
    defaultRemote ||
    branchRemote ||
    (remotes.length === 1 || remotes.includes("origin") ? fallback : "")

  if (!remote) throw new Error("Choose a push remote in Git before pushing this branch.")

  const refspecs = await orElse(
    exec,
    inDir(dir, ["config", "--get-all", `remote.${remote}.push`]),
    "",
  )
  const mode = (await config("push.default")) || "simple"
  let target = `refs/heads/${branch}`

  if (refspecs) {
    if (refspecs.includes("\n")) {
      throw new Error("Cannot choose one destination for this branch. Push it with Git.")
    }

    const mapping = await orElse(
      exec,
      inDir(dir, [
        "for-each-ref",
        "--format=%(push:remotename)|%(push:remoteref)",
        `refs/heads/${branch}`,
      ]),
      "",
    )
    const [mappedRemote, mappedRef] = mapping.split("|")

    if (mappedRemote !== remote || !mappedRef) {
      throw new Error("Cannot resolve this Git push mapping. Push the branch with Git.")
    }

    target = mappedRef
  } else if (mode === "nothing") {
    throw new Error("Git is configured not to push by default. Push the branch with Git.")
  } else if (mode === "upstream") {
    if (!upstream || remote !== branchRemote || !merge.startsWith("refs/heads/")) {
      throw new Error("Cannot resolve this branch's push destination. Push it with Git.")
    }

    target = merge
  } else if (mode === "simple" && upstream && remote === branchRemote && merge !== target) {
    throw new Error("The upstream branch has a different name. Push the branch with Git.")
  } else if (!["simple", "current", "matching", "upstream"].includes(mode)) {
    throw new Error("Cannot resolve this Git push configuration. Push the branch with Git.")
  }

  if (!target.startsWith("refs/heads/")) throw new Error("The push destination is not a branch.")

  await exec(inDir(dir, ["check-ref-format", target]))

  const args = ["push"]

  if (!upstream) args.push("--set-upstream")

  args.push("--", remote, `refs/heads/${branch}:${target}`)

  return { branch, remote, target: target.slice("refs/heads/".length), args }
}

/** Pushes the resolved branch without prompting for credentials. */
async function push(
  exec: Exec,
  dir: string,
  destination: Awaited<ReturnType<typeof pushDestination>>,
) {
  // `runCommand` already turns git's credential prompt off, on every platform.
  await exec(inDir(dir, destination.args), { timeoutMs: NETWORK_TIMEOUT_MS })

  return `Pushed ${destination.branch}.`
}

/** Reads a GitHub-compatible host, owner and repository from a remote URL. */
function githubRemote(url: string): { host: string; owner: string; repository: string } | null {
  const match =
    /^(?:https:\/\/|ssh:\/\/(?:[^@/]+@)?|(?:[^@/:]+@)?)([^/:]+)(?::|\/)([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(
      url,
    )

  if (!match?.[1] || !match[2] || !match[3]) return null

  return { host: match[1].toLowerCase(), owner: match[2], repository: match[3] }
}

/** Refuses a PR if gh cannot be given the exact pushed branch on the inferred base host. */
async function prHead(exec: Exec, dir: string, remote: string, branch: string) {
  const urls = (
    await orElse(exec, inDir(dir, ["remote", "get-url", "--push", "--all", remote]), "")
  )
    .split("\n")
    .filter(Boolean)
  const pushed = urls.length === 1 && urls[0] ? githubRemote(urls[0]) : null

  if (!pushed)
    throw new Error("Cannot identify one GitHub push destination. Check the remote's push URL.")

  const names = (await orElse(exec, inDir(dir, ["remote"]), "")).split("\n").filter(Boolean)
  let base = names.length === 1 ? names[0] : ""

  if (names.includes("origin")) base = "origin"

  if (names.includes("upstream")) base = "upstream"

  if (!base) throw new Error("Cannot identify the pull request base. Configure an origin remote.")

  const url = await orElse(exec, inDir(dir, ["remote", "get-url", base]), "")
  const baseRepo = githubRemote(url)

  if (
    !baseRepo ||
    baseRepo.host !== pushed.host ||
    baseRepo.repository.toLowerCase() !== pushed.repository.toLowerCase()
  ) {
    throw new Error(
      "The push and base remotes do not identify the same GitHub repository name and host. Open the pull request with gh.",
    )
  }

  return {
    head:
      pushed.owner.toLowerCase() === baseRepo.owner.toLowerCase()
        ? branch
        : `${pushed.owner}:${branch}`,
    repo: `${baseRepo.host}/${baseRepo.owner}/${baseRepo.repository}`,
  }
}

/** Opens a pull request for the branch (pushing it first), or finds the one already open. */
async function openPr(exec: Exec, dir: string): Promise<{ output: string; url: string | null }> {
  await assertPushStaysInFolder(exec, dir, await folderScope(exec, dir))

  const destination = await pushDestination(exec, dir)
  const { head, repo } = await prHead(exec, dir, destination.remote, destination.target)
  const pushed = await push(exec, dir, destination)

  try {
    const out = await gh(dir, ["pr", "create", "--fill", "--repo", repo, "--head", head])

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
      const { pathspec } = await folderScope(exec, dir)

      await exec(inDir(dir, ["add", "--all", ...pathspec]))
      output = await exec(
        inDir(dir, ["commit", "--quiet", "--message", action.message, ...pathspec]),
      ).then((out) => out.trim() || "Committed.")
      break
    }

    case "push": {
      await assertPushStaysInFolder(exec, dir, await folderScope(exec, dir))

      const destination = await pushDestination(exec, dir)

      output = await push(exec, dir, destination)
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
