import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs"
import { access, opendir } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, isAbsolute, join } from "node:path"

import { projectPathProblem, withoutTrailingSlash } from "@vex/core/projects/project-path"
import type { DirEntry, DirListing } from "@vex/core/projects/schema"
import type { Exec } from "@vex/engines/checkpoints"

/**
 * Project folders on this computer: checking a folder the hub names before working in it, listing
 * folders for the add-project dialog, and keeping Vex's own `.vex/` out of the repository.
 */

/** The most child folders one listing returns. */
const MAX_DIRS = 500

/** The real home folder (symlinks resolved), which every project folder must be inside. */
export function realHome(home = homedir()): string {
  return realpathSync(home)
}

/**
 * The project folder to work in: `path` checked as given, then its real path (symlinks resolved)
 * checked again against the real home, so a link cannot lead elsewhere; it must be an existing
 * folder. Returns the real path. Throws with the words to show the user.
 */
export function projectFolder(path: string, home = homedir()): string {
  const problem = projectPathProblem(path, home)

  if (problem) throw new Error(problem)

  let real: string

  try {
    real = realpathSync(path)
  } catch {
    throw new Error("The project folder no longer exists on this computer.")
  }

  const escaped = projectPathProblem(real, realHome(home))

  if (escaped) throw new Error("The project folder leads outside your home folder.")

  if (!statSync(real).isDirectory()) throw new Error("The project path is not a folder.")

  return real
}

/** The branch checked out in `folder`, or null when it is not a git repository (or detached). */
export async function currentBranch(exec: Exec, folder: string): Promise<string | null> {
  const branch = await exec(["git", "-C", folder, "symbolic-ref", "--short", "-q", "HEAD"]).then(
    (out) => out.trim(),
    () => "",
  )

  return branch || null
}

/** Whether `folder` is the top of a git repository (its own `.git`, a folder or a worktree file). */
async function isGitTop(folder: string): Promise<boolean> {
  return access(join(folder, ".git")).then(
    () => true,
    () => false,
  )
}

/**
 * A folder and its child folders (hidden ones and links left out), for picking a project. No path
 * lists the home folder; any other must pass {@link projectFolder}. Reads without blocking (the
 * desktop app runs this in Electron's main process), and checks for a repository only in the
 * {@link MAX_DIRS} children it returns.
 */
export async function listDirs(
  exec: Exec,
  path: string | null,
  homeDir = homedir(),
): Promise<DirListing> {
  const home = realHome(homeDir)
  const asked = path ? withoutTrailingSlash(path) : home
  const folder = asked === home ? home : projectFolder(asked, homeDir)

  // Names only: every child must be seen to sort them, but nothing else is read for the rest.
  const names: string[] = []

  for await (const entry of await opendir(folder)) {
    if (entry.isDirectory() && !entry.name.startsWith(".")) names.push(entry.name)
  }

  names.sort((a, b) => a.localeCompare(b))

  const dirs = await Promise.all(
    names.slice(0, MAX_DIRS).map(async (name): Promise<DirEntry> => {
      const child = join(folder, name)

      return { name, path: child, git: await isGitTop(child) }
    }),
  )
  const git = await isGitTop(folder)

  return {
    path: folder,
    parent: folder === home ? null : dirname(folder),
    home,
    git,
    branch: git ? await currentBranch(exec, folder) : null,
    dirs,
  }
}

/**
 * Keeps `.vex/` and `.kriya/` (Vex's worktrees and attachments) out of the repository by
 * listing it in `.git/info/exclude`, the repository's own ignore file that is never committed. A
 * folder that is not a git repository is left as it is.
 */
export async function excludeVexFolder(exec: Exec, folder: string): Promise<void> {
  const common = await exec(["git", "-C", folder, "rev-parse", "--git-common-dir"]).then(
    (out) => out.trim(),
    () => "",
  )

  if (!common) return

  const gitDir = isAbsolute(common) ? common : join(folder, common)
  const exclude = join(gitDir, "info", "exclude")
  const current = existsSync(exclude) ? readFileSync(exclude, "utf8") : ""

  const lines = new Set(current.split("\n").map((line) => line.trim()))
  const missing = [".vex/", ".kriya/"].filter((entry) => !lines.has(entry))

  if (missing.length === 0) return

  mkdirSync(dirname(exclude), { recursive: true })
  // `.kriya/` is where attachments and worktrees went before the rename: a project that already
  // has it keeps it, and both stay out of the repository.
  appendFileSync(
    exclude,
    `${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`,
  )
}
