import type { ChangedFile, ChangesEvent } from "@kriyabot/protocol/engine-event"
import { errorMessage } from "@kriyabot/shared/errors"

/**
 * Checkpoints of a bot's folder around each CLI turn, in a shadow git repository of their own
 * (`gitDir`), so a bot folder's own `.git`, if it has one, is never touched. Before a turn the
 * folder is captured; after it, the turn's patch and the chat's (from the chat's first capture)
 * become one `changes` event. Runs plain `git` argv commands through `exec`, so the local runner
 * and the cloud sandbox share it.
 */

/** Runs one command and resolves its stdout; rejects when it exits non-zero. */
export type Exec = (argv: string[]) => Promise<string>

/** Where checkpoints live and what they capture. */
export interface CheckpointPlace {
  /** The shadow repository, outside the bot's folder. */
  gitDir: string
  /** The bot's folder. */
  workTree: string
}

/** Paths never captured: dependencies, build output, caches, and what Kriyabot writes itself. */
const EXCLUDES = [
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  "dist",
  "build",
  ".cache",
  "target",
  ".DS_Store",
  "attachments",
  ".claude/skills",
  ".codex/skills",
  ".agents/skills",
].map((name) => `:(exclude,glob)**/${name}/**`)

/** The most a patch keeps; past it the event says `truncated` and the stats still count. */
export const MAX_PATCH_CHARS = 400_000

/** Fixed identity for checkpoint commits, so no user config is needed. */
const IDENTITY = ["-c", "user.name=Kriya", "-c", "user.email=kriya@localhost"]

const git = (place: CheckpointPlace, args: readonly string[]) => [
  "git",
  `--git-dir=${place.gitDir}`,
  `--work-tree=${place.workTree}`,
  "-c",
  "core.quotepath=off",
  "-c",
  "core.autocrlf=false",
  ...IDENTITY,
  ...args,
]

/** A ref per chat for its first capture, the base of the chat's whole diff. */
const chatRef = (chat: string) => `refs/kriya/chats/${chat.replaceAll(/[^\w-]/g, "_")}`

/** Captures the folder as a commit and returns its id. */
async function capture(exec: Exec, place: CheckpointPlace): Promise<string> {
  await exec(git(place, ["add", "--all", "--ignore-errors", "--", ".", ...EXCLUDES]))

  const tree = (await exec(git(place, ["write-tree"]))).trim()

  return (await exec(git(place, ["commit-tree", tree, "-m", "checkpoint"]))).trim()
}

/** The shadow repository, made on first use. */
async function ensureRepo(exec: Exec, place: CheckpointPlace): Promise<void> {
  const exists = await exec(git(place, ["rev-parse", "--git-dir"])).then(
    () => true,
    () => false,
  )

  if (exists) return

  // The directory is the repository itself (no `.git` inside), used with an outside work tree.
  await exec(["git", "init", "--quiet", "--bare", place.gitDir])
  await exec(["git", `--git-dir=${place.gitDir}`, "config", "core.bare", "false"])
}

/** What a turn captured before it ran: the commit, and the chat's base. */
export interface Checkpoint {
  before: string
  base: string
}

/**
 * Captures the folder before a turn and makes sure the chat has a base. Null when git is missing
 * or fails, so a turn never fails over its checkpoint.
 */
export async function beginCheckpoint(
  exec: Exec,
  place: CheckpointPlace,
  chat: string,
): Promise<Checkpoint | null> {
  try {
    await ensureRepo(exec, place)

    const before = await capture(exec, place)
    const ref = chatRef(chat)

    const base = await exec(git(place, ["rev-parse", "--verify", "--quiet", ref])).then(
      (id) => id.trim(),
      async () => {
        await exec(git(place, ["update-ref", ref, before]))

        return before
      },
    )

    return { before, base }
  } catch {
    return null
  }
}

const STATUS: Readonly<Record<string, ChangedFile["status"]>> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  T: "modified",
  C: "added",
}

/** `--numstat -z --find-renames` output as files: counts, then the path (or old and new). Pure. */
export function parseNumstat(numstat: string, statuses: string): ChangedFile[] {
  const status = new Map<string, ChangedFile["status"]>()
  const fields = statuses.split("\0")

  for (let at = 0; at < fields.length;) {
    const code = fields[at]?.charAt(0) ?? ""
    const renamed = code === "R" || code === "C"
    const path = fields[at + (renamed ? 2 : 1)]

    if (path) status.set(path, STATUS[code] ?? "modified")

    at += renamed ? 3 : 2
  }

  const files: ChangedFile[] = []
  const parts = numstat.split("\0")

  for (let at = 0; at < parts.length;) {
    const head = parts[at] ?? ""

    if (!head) {
      at++

      continue
    }

    const [added = "0", removed = "0", inline = ""] = head.split("\t")
    const renamed = inline === ""
    const oldPath = renamed ? parts[at + 1] : undefined
    const path = renamed ? (parts[at + 2] ?? "") : inline
    const binary = added === "-"

    const file: ChangedFile = {
      path,
      status: status.get(path) ?? "modified",
      added: binary ? 0 : Number(added),
      removed: binary ? 0 : Number(removed),
    }

    if (oldPath) file.oldPath = oldPath

    if (binary) file.binary = true

    files.push(file)
    at += renamed ? 3 : 1
  }

  return files
}

/** The diff between two captures: its files and its patch (capped). */
async function diffBetween(
  exec: Exec,
  place: CheckpointPlace,
  from: string,
  to: string,
): Promise<{ files: ChangedFile[]; patch: string; truncated: boolean }> {
  const range = [from, to]
  const numstat = await exec(git(place, ["diff", "--numstat", "-z", "--find-renames", ...range]))
  const statuses = await exec(
    git(place, ["diff", "--name-status", "-z", "--find-renames", ...range]),
  )
  const files = parseNumstat(numstat, statuses)

  if (files.length === 0) return { files, patch: "", truncated: false }

  const full = await exec(
    git(place, ["diff", "--no-color", "--no-ext-diff", "--find-renames", ...range]),
  )
  const truncated = full.length > MAX_PATCH_CHARS

  return { files, patch: truncated ? "" : full, truncated }
}

/**
 * Captures the folder after a turn: the `changes` event for what the turn changed and what the
 * chat has changed so far, or null when nothing changed (or git failed).
 */
export async function finishCheckpoint(
  exec: Exec,
  place: CheckpointPlace,
  checkpoint: Checkpoint,
): Promise<ChangesEvent | null> {
  try {
    const after = await capture(exec, place)
    const turn = await diffBetween(exec, place, checkpoint.before, after)

    if (turn.files.length === 0) return null

    const chat = await diffBetween(exec, place, checkpoint.base, after)

    const event: ChangesEvent = {
      type: "changes",
      files: turn.files,
      patch: turn.patch,
      chatFiles: chat.files,
      chatPatch: chat.patch,
    }

    if (turn.truncated || chat.truncated) event.truncated = true

    return event
  } catch (cause) {
    // A failed diff costs the changes view, never the turn.
    console.warn(`Checkpoint diff failed: ${errorMessage(cause, "unknown")}`)

    return null
  }
}
