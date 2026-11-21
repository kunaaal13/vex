import { parseRunsOn, runsOnColumn } from "@vex/core/projects/chat-runner"
import { ChatEnvironment, type ChatProject, type ChatRunner } from "@vex/core/projects/schema"
import { isNumber, isString } from "@vex/core/utils/guards"
import { z } from "zod"

/** A chat's project, on its BotAgent's `threads` row (`project_id`, `environment`, …). */

const ChatProjectRow = z.object({
  project_id: z.int().positive().nullable(),
  environment: ChatEnvironment.nullable(),
  worktree_path: z.string().nullable(),
  branch: z.string().nullable(),
})

const ChatPlacementRow = ChatProjectRow.extend({ runs_on: z.string().nullable() })

/** The chat's stored workspace columns, including the branch needed to resolve a worktree. */
export type ChatPlacement = z.infer<typeof ChatPlacementRow>

/** Reads project and runner together; an existing chat may have no project or runner override. */
export function chatPlacementOf(
  storage: DurableObjectStorage,
  threadId: number,
): ChatPlacement | null {
  const [row] = storage.sql
    .exec(
      "SELECT project_id, environment, worktree_path, branch, runs_on FROM threads WHERE id = ?",
      threadId,
    )
    .toArray()

  return row ? ChatPlacementRow.parse(row) : null
}

/** Compares the stored workspace, not the reported branch, which can change in the same folder. */
export function chatPlacementMatches(
  storage: DurableObjectStorage,
  threadId: number,
  placement: ChatPlacement,
): boolean {
  const [row] = storage.sql
    .exec(
      `SELECT 1 FROM threads WHERE id = ? AND project_id IS ? AND environment IS ?
        AND worktree_path IS ? AND runs_on IS ?`,
      threadId,
      placement.project_id,
      placement.environment,
      placement.worktree_path,
      placement.runs_on,
    )
    .toArray()

  return !!row
}

/** A `threads` row's project columns as the chat's project; null when it has none. */
export function toChatProject(row: Record<string, SqlStorageValue>): ChatProject | null {
  const parsed = ChatProjectRow.safeParse({
    project_id: row.project_id ?? null,
    environment: row.environment ?? null,
    worktree_path: row.worktree_path ?? null,
    branch: row.branch ?? null,
  })

  if (!parsed.success || !isNumber(parsed.data.project_id)) return null

  return {
    projectId: parsed.data.project_id,
    environment: parsed.data.environment ?? "checkout",
    worktreePath: parsed.data.worktree_path,
    branch: parsed.data.branch,
  }
}

/** The chat's project, or null when it works in the bot's own folder (or does not exist). */
export function chatProjectOf(storage: DurableObjectStorage, threadId: number): ChatProject | null {
  const [row] = storage.sql
    .exec(
      "SELECT project_id, environment, worktree_path, branch FROM threads WHERE id = ?",
      threadId,
    )
    .toArray()

  return row ? toChatProject(row) : null
}

/** A `threads` row's `runs_on` as the chat's own place to run; null when it runs where its bot does. */
export function toChatRunner(row: Record<string, SqlStorageValue>): ChatRunner | null {
  return parseRunsOn(isString(row.runs_on) ? row.runs_on : null)
}

/** Where the chat says it runs, or null when it runs where its bot does (or does not exist). */
export function chatRunnerOf(storage: DurableObjectStorage, threadId: number): ChatRunner | null {
  const [row] = storage.sql.exec("SELECT runs_on FROM threads WHERE id = ?", threadId).toArray()

  return row ? toChatRunner(row) : null
}

/** Why a chat's project cannot change now: it does not exist, or a message was already sent. */
export type BindRefusal = "missing" | "started"

/** Runs one chat's placement settings in call order, including their async checks. */
export function queueChatPlacement(
  pending: Map<number, Promise<void>>,
  threadId: number,
  apply: () => Promise<void>,
): Promise<void> {
  const previous = pending.get(threadId) ?? Promise.resolve()
  const current = previous.then(apply, apply).finally(() => {
    if (pending.get(threadId) === current) pending.delete(threadId)
  })

  pending.set(threadId, current)

  return current
}

/** A chat's placement stops being editable once it records a turn or event. */
export function chatHasTurnOrEvent(storage: DurableObjectStorage, threadId: number): boolean {
  const started = storage.sql
    .exec(
      `SELECT 1 FROM turns WHERE thread_id = ?
        UNION ALL SELECT 1 FROM events WHERE thread_id = ? LIMIT 1`,
      threadId,
      threadId,
    )
    .toArray()

  return started.length > 0
}

/** Why a chat's project or runner cannot change now, or null when it can. */
function bindRefusal(storage: DurableObjectStorage, threadId: number): BindRefusal | null {
  const exists = storage.sql.exec("SELECT id FROM threads WHERE id = ?", threadId).toArray()

  if (exists.length === 0) return "missing"

  return chatHasTurnOrEvent(storage, threadId) ? "started" : null
}

/**
 * Sets a chat's project (null: back to the bot's folder). Only before its first message: after
 * that the chat's session, checkpoints and worktree belong to where it started.
 */
export function bindChatProject(
  storage: DurableObjectStorage,
  threadId: number,
  binding: ChatProject | null,
): BindRefusal | null {
  const refused = bindRefusal(storage, threadId)

  if (refused) return refused

  storage.sql.exec(
    "UPDATE threads SET project_id = ?, environment = ?, worktree_path = ?, branch = ? WHERE id = ?",
    binding?.projectId ?? null,
    binding?.environment ?? null,
    binding?.worktreePath ?? null,
    binding?.branch ?? null,
    threadId,
  )

  return null
}

/**
 * Sets where a chat runs (null: where its bot runs), only before its first message, like its
 * project. `dropProject` lets go of a project that is not on the new runner.
 */
export function bindChatRunner(
  storage: DurableObjectStorage,
  threadId: number,
  runner: ChatRunner | null,
  dropProject: boolean,
): BindRefusal | null {
  const refused = bindRefusal(storage, threadId)

  if (refused) return refused

  storage.sql.exec("UPDATE threads SET runs_on = ? WHERE id = ?", runsOnColumn(runner), threadId)

  if (dropProject) bindChatProject(storage, threadId, null)

  return null
}

/** Records the branch a project chat's folder has checked out now (after a switch in the app). */
export function setChatBranch(
  storage: DurableObjectStorage,
  threadId: number,
  branch: string | null,
): void {
  storage.sql.exec("UPDATE threads SET branch = ? WHERE id = ?", branch, threadId)
}

/** Gives a branch of a chat the same project, folder and runner as the chat it came from. */
export function copyChatProject(storage: DurableObjectStorage, from: number, to: number): void {
  storage.sql.exec(
    `UPDATE threads SET (project_id, environment, worktree_path, branch, runs_on) =
      (SELECT project_id, environment, worktree_path, branch, runs_on FROM threads WHERE id = ?)
      WHERE id = ?`,
    from,
    to,
  )
}
