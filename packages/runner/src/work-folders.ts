import { lstatSync } from "node:fs"
import { isAbsolute, join, relative, resolve, sep } from "node:path"

import type { RunnerProject } from "@vex/core/protocol/runner"
import type { CheckpointPlace } from "@vex/engines/checkpoints"

import { projectFolder } from "./projects/project"
import { worktreeFolder } from "./projects/worktree"

/** A bot's folder name, as `RunnerTurn.folder` allows it: one plain name, never a path. */
const BOT_FOLDER = /^[\w-]+$/

/**
 * A bot's folder under the runner's `root`, checked again here whatever the hub's schema allowed:
 * one plain name directly inside `root`, and not a symlink that would lead out of it.
 */
export function botFolder(root: string, folder: string): string {
  if (!BOT_FOLDER.test(folder)) throw new Error("Refused an unsafe bot folder")

  const base = resolve(root)
  const dir = resolve(base, folder)
  const inside = relative(base, dir)

  if (!inside || inside.includes(sep) || inside.startsWith("..") || isAbsolute(inside)) {
    throw new Error("Refused an unsafe bot folder")
  }

  if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error("Refused an unsafe bot folder")
  }

  return dir
}

/** A project chat's folder: its worktree in the checked project folder, or that folder itself. */
export function projectWorkFolder(project: RunnerProject): string {
  const projectDir = projectFolder(project.path)

  return project.worktree ? worktreeFolder(projectDir, project.worktree.slug) : projectDir
}

/** Where a turn works: a project chat's folder, else the bot's folder under the root. */
export function workFolder(
  root: string,
  folder: string,
  project: RunnerProject | undefined,
): string {
  return project ? projectWorkFolder(project) : botFolder(root, folder)
}

/**
 * Where a folder's checkpoints live: under the root, never inside the folder (a project's
 * repository is the user's own). A bot folder has one shadow repository; a project has one per
 * bot (and per worktree), holding each chat's refs, so a branch of a chat still finds the refs it
 * copied.
 */
export function checkpointPlace(
  root: string,
  folder: string,
  cwd: string,
  project: RunnerProject | undefined,
): CheckpointPlace {
  if (!project) return { gitDir: join(root, ".checkpoints", `${folder}.git`), workTree: cwd }

  const name = project.worktree ? `${folder}-${project.worktree.slug}` : folder

  return {
    gitDir: join(root, ".checkpoints", "projects", String(project.id), `${name}.git`),
    workTree: cwd,
  }
}
