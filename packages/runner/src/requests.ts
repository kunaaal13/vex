import { existsSync } from "node:fs"

import type { ViewAppearance, ViewPreview } from "@vex/core/attachments/html-view-schema"
import type { FromRunner, RunnerEngine, ToRunner } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import { listAcpModels } from "@vex/engines/acp-client"
import { type Exec, restoreCheckpoint } from "@vex/engines/checkpoints"

import type { RunnerLog } from "./log"
import { runObsidianAction } from "./obsidian"
import type { RunningAdapter } from "./processes/adapter"
import type { FolderLeases } from "./projects/folder-lease"
import { runGitAction } from "./projects/git-actions"
import { listDirs, projectFolder } from "./projects/project"
import { removeWorktree, worktreeFolder } from "./projects/worktree"
import { checkpointPlace, projectWorkFolder, workFolder } from "./work-folders"

/**
 * The runner's answers to the hub's one-off requests (folder listing, git actions, restores,
 * worktree removal, vault actions, model lists, previews and guard reviews). Each answers exactly
 * once, with its result or a short error; none throws.
 */

/** What the request handlers need from the runner around them. */
export interface RequestContext {
  /** The folder bots work in. */
  root: string
  /** Per-folder exclusion shared with the runner's turns. */
  folders: FolderLeases
  log: RunnerLog
  /** Runs git (and other argv commands) for projects, worktrees and checkpoints. */
  exec: Exec
  /** Sends an answer to the hub. */
  send: (message: FromRunner) => void
  /** Starts the adapter for `engine` in `cwd`; throws when it is not installed. */
  startAdapter: (engine: RunnerEngine, cwd: string) => RunningAdapter
  /** The desktop app's view checker, when there is one. */
  preview?: ((html: string, appearance: ViewAppearance) => Promise<ViewPreview>) | undefined
  /** The local guard model, when there is one. */
  guard?: ((prompt: string) => Promise<{ pDeny: number }>) | undefined
}

/** A request message from the hub, by type. */
type Request<Type extends ToRunner["type"]> = Extract<ToRunner, { type: Type }>

/** The handlers, one per request type, bound to `context`. */
export function requestHandlers(context: RequestContext) {
  const { root, folders, log, exec, send } = context

  /** Scores one formatted prompt with the local `auto-200m-2` model, failing closed on error. */
  async function reviewGuard({ requestId, prompt }: Request<"guard.review">): Promise<void> {
    if (!context.guard) {
      send({ type: "guard.reviewed", requestId, error: "This runner cannot run auto-200m-2" })

      return
    }

    try {
      const verdict = await context.guard(prompt)

      send({ type: "guard.reviewed", requestId, pDeny: verdict.pDeny })
    } catch (cause) {
      const error = errorMessage(cause, "Local auto-200m-2 guard failed").slice(0, 500)

      send({ type: "guard.reviewed", requestId, error })
    }
  }

  /** Checks a bot's view with the app's previewer and answers with what it saw, or why it could not. */
  async function previewView({
    requestId,
    html,
    appearance,
  }: Request<"view.preview">): Promise<void> {
    if (!context.preview) {
      send({ type: "view.previewed", requestId, error: "This runner cannot preview" })

      return
    }

    try {
      const preview = await context.preview(html, appearance)

      send({ type: "view.previewed", requestId, preview })
    } catch (cause) {
      const error = errorMessage(cause, "The preview failed").slice(0, 500)

      send({ type: "view.previewed", requestId, error })
    }
  }

  /**
   * Runs a git action the user clicked, in the chat's folder only (its worktree, or the project
   * folder), and answers. Anything but a status waits until no turn works there.
   */
  async function answerGit({ requestId, project, action }: Request<"git.run">): Promise<void> {
    try {
      const cwd = projectWorkFolder(project)

      if (!existsSync(cwd)) {
        throw new Error("This chat's worktree is not there yet. Send a message to make it.")
      }

      const run = () => runGitAction(exec, cwd, action)
      // A status only reads, so it runs beside a turn.
      const result = await (action.kind === "status"
        ? run()
        : folders.change(cwd, "Wait for the bot's reply to finish, then try again.", run))

      if (action.kind !== "status") log.info(`git ${action.kind} in ${cwd}`)

      send({ type: "git.result", requestId, result })
    } catch (cause) {
      send({ type: "git.result", requestId, error: errorMessage(cause, "The git action failed") })
    }
  }

  /** Runs one scoped vault action and answers with its bounded text, or a short refusal. */
  async function answerObsidian({
    requestId,
    path,
    action,
  }: Request<"obsidian.call">): Promise<void> {
    try {
      const output = await runObsidianAction(path, action)

      send({ type: "obsidian.result", requestId, output })
    } catch (cause) {
      send({
        type: "obsidian.result",
        requestId,
        error: errorMessage(cause, "The Obsidian action failed").slice(0, 500),
      })
    }
  }

  /** Removes an archived chat's worktree (and its merged branch) and answers. */
  async function answerWorktreeRemove({
    requestId,
    project,
    deleteBranch,
  }: Request<"worktree.remove">): Promise<void> {
    try {
      if (!project.worktree) throw new Error("This chat has no worktree")

      const projectDir = projectFolder(project.path)
      const dir = worktreeFolder(projectDir, project.worktree.slug)
      const { worktree } = project
      const removed = await folders.change(dir, "A turn is still running in this worktree", () =>
        removeWorktree(exec, projectDir, worktree, deleteBranch ? "if-merged" : "keep"),
      )

      log.info(`Removed the worktree ${dir}`)
      send({ type: "worktree.removed", requestId, removed })
    } catch (cause) {
      send({
        type: "worktree.removed",
        requestId,
        error: errorMessage(cause, "Could not remove the worktree"),
      })
    }
  }

  /** Puts a bot's or project's folder back to a checkpoint; refused while a turn works in it. */
  async function restoreFiles({
    requestId,
    folder,
    ref,
    project,
  }: Request<"files.restore">): Promise<void> {
    try {
      const cwd = workFolder(root, folder, project)
      const result = await folders.change(cwd, "A turn is still running in this folder", () =>
        restoreCheckpoint(exec, checkpointPlace(root, folder, cwd, project), ref),
      )

      log.info(`Restored ${cwd} to ${ref}`)
      send({ type: "files.restored", requestId, result })
    } catch (cause) {
      send({
        type: "files.restored",
        requestId,
        error: errorMessage(cause, "Could not restore the files"),
      })
    }
  }

  /** Answers `dirs.list` for the add-project dialog. */
  async function answerDirs({ requestId, path }: Request<"dirs.list">): Promise<void> {
    try {
      send({ type: "dirs.listed", requestId, listing: await listDirs(exec, path) })
    } catch (cause) {
      send({
        type: "dirs.listed",
        requestId,
        error: errorMessage(cause, "Could not list that folder"),
      })
    }
  }

  /** Lists the models an engine's CLI offers this login, from a short-lived adapter. */
  async function listModels({ requestId, engineId }: Request<"models.list">): Promise<void> {
    let adapter: RunningAdapter | null = null

    try {
      adapter = context.startAdapter(engineId, root)

      const models = await listAcpModels(adapter.io, root)

      send({ type: "models.result", requestId, models })
    } catch (cause) {
      send({
        type: "models.result",
        requestId,
        models: [],
        error: errorMessage(cause, "Could not list models"),
      })
    } finally {
      void adapter?.stop()
    }
  }

  return {
    "guard.review": reviewGuard,
    "view.preview": previewView,
    "git.run": answerGit,
    "obsidian.call": answerObsidian,
    "worktree.remove": answerWorktreeRemove,
    "files.restore": restoreFiles,
    "dirs.list": answerDirs,
    "models.list": listModels,
  }
}

/** The request types {@link requestHandlers} answers. */
export type RequestType = keyof ReturnType<typeof requestHandlers>
