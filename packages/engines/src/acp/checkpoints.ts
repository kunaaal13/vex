import type {
  ChangedFile,
  ChangesEvent,
  CheckpointRef,
  RestoreResult,
} from "@vex/core/engines/events"
import { errorMessage } from "@vex/core/utils/errors"
import { isUndefined } from "@vex/core/utils/guards"

/**
 * Checkpoints of a bot's folder around each CLI turn, in a shadow git repository of their own
 * (`gitDir`), so a bot folder's own `.git`, if it has one, is never touched. Before a turn the
 * folder is captured; after it, the turn's patch and the chat's (from the chat's first capture)
 * become one `changes` event. A turn that changed files keeps its before-capture as a ref, so the
 * folder can be restored to it. Runs plain `git` argv commands through `exec`, so the local runner
 * and the cloud sandbox share it.
 */

/** Bounds a command's caller asks for; an exec may ignore any of them. */
export interface ExecLimit {
  /** Past this many bytes of stdout the caller only needs to know there were more. */
  maxBytes?: number
  /** How long the command may run before it is stopped and rejects. */
  timeoutMs?: number
  /** Stops the command and rejects once aborted. */
  signal?: AbortSignal
}

/**
 * Runs one command and resolves its stdout; rejects when it exits non-zero. With
 * `limit.maxBytes`, it may stop the command once stdout passes it and resolve what it read, which
 * is then longer than the limit; an exec that ignores `limit` reads everything.
 */
export type Exec = (argv: string[], limit?: ExecLimit) => Promise<string>

/** Where checkpoints live and what they capture. */
export interface CheckpointPlace {
  /** The shadow repository, outside the bot's folder. */
  gitDir: string
  /** The bot's folder. */
  workTree: string
}

/** Paths never captured: dependencies, build output, caches, and what Vex writes itself. */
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
  ".vex",
  ".kriya",
  ".claude/skills",
  ".codex/skills",
  ".agents/skills",
].map((name) => `:(exclude,glob)**/${name}/**`)

/** The most a patch keeps, in UTF-8 bytes; past it the event says `truncated` and the stats still count. */
export const MAX_PATCH_BYTES = 400_000

/** Fixed identity for checkpoint commits, so no user config is needed. */
const IDENTITY = ["-c", "user.name=Vex", "-c", "user.email=vex@localhost"]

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

const refName = (chat: string) => chat.replaceAll(/[^\w-]/g, "_")

/**
 * The legacy name of a `refs/vex/…` checkpoint, or null for other refs.
 * A shadow repository made by an older build holds its chat bases and turn captures under this
 * prefix; without the mapping every chat would lose the base of its diff and its revert history.
 */
export function legacyRefOf(ref: CheckpointRef): CheckpointRef | null {
  return ref.startsWith("refs/vex/") ? `refs/kriya/${ref.slice("refs/vex/".length)}` : null
}

/** The equivalent ref under the other prefix, for checkpoints made by either version. */
function alternateRefOf(ref: CheckpointRef): CheckpointRef | null {
  return (
    legacyRefOf(ref) ??
    (ref.startsWith("refs/kriya/") ? `refs/vex/${ref.slice("refs/kriya/".length)}` : null)
  )
}

/**
 * Points `ref` at the commit under its alternate name when only that name exists.
 */
async function adoptAlternateRef(
  exec: Exec,
  place: CheckpointPlace,
  ref: CheckpointRef,
): Promise<void> {
  const alternate = alternateRefOf(ref)

  if (alternate === null) return

  const missing = await exec(git(place, ["rev-parse", "--verify", "--quiet", ref])).then(
    () => false,
    () => true,
  )

  if (!missing) return

  const previous = await exec(git(place, ["rev-parse", "--verify", "--quiet", alternate])).then(
    (id) => id.trim(),
    () => null,
  )

  if (previous !== null) await exec(git(place, ["update-ref", ref, previous]))
}

/** A ref per chat for its first capture, the base of the chat's whole diff. */
const chatRef = (chat: string) => `refs/kriya/chats/${refName(chat)}`

/** A ref per turn for its before-capture, kept while the turn's changes can be reverted. */
export const turnRef = (chat: string, turn: number): CheckpointRef =>
  `refs/kriya/turns/${refName(chat)}/${turn}`

/** The folder as it was just before the last restore, so the restore can be undone. */
export const UNDO_REF: CheckpointRef = "refs/kriya/undo"

/** Captures the folder as a commit and returns its id. */
async function capture(exec: Exec, place: CheckpointPlace): Promise<string> {
  await exec(git(place, ["add", "--all", "--ignore-errors", "--", ".", ...EXCLUDES]))

  const tree = (await exec(git(place, ["write-tree"]))).trim()

  return (await exec(git(place, ["commit-tree", tree, "-m", "checkpoint"]))).trim()
}

/** The most nested repositories a changes event or restore names. */
const MAX_UNCOVERED = 50

/**
 * Nested repositories in `git ls-files --stage -z` output: the paths git recorded as gitlinks
 * (mode 160000), which a checkpoint holds as a commit id, not as files. Pure.
 */
export function parseGitlinks(staged: string): string[] {
  const paths: string[] = []

  for (const entry of staged.split("\0")) {
    if (!entry.startsWith("160000 ")) continue

    const tab = entry.indexOf("\t")

    if (tab >= 0) paths.push(entry.slice(tab + 1))

    if (paths.length >= MAX_UNCOVERED) break
  }

  return paths
}

/** The nested repositories the last capture recorded as gitlinks; empty when git cannot say. */
async function nestedRepos(exec: Exec, place: CheckpointPlace): Promise<string[]> {
  return exec(git(place, ["ls-files", "--stage", "-z"])).then(parseGitlinks, () => [])
}

/** Loose objects past this count get the shadow repository packed. */
export const LOOSE_OBJECT_LIMIT = 2_000

/** How long a garbage collection of a shadow repository may run. */
const GC_TIMEOUT_MS = 10 * 60_000

/** Shadow repositories being collected now, so one is never collected twice at once. */
const collecting = new Set<string>()

/** The `count:` line of `git count-objects -v`: how many loose objects the repository holds. Pure. */
export function looseObjectCount(countObjects: string): number {
  const match = /^count: (\d+)$/m.exec(countObjects)

  return match?.[1] ? Number(match[1]) : 0
}

/**
 * Packs the shadow repository once its loose objects pass {@link LOOSE_OBJECT_LIMIT}, so captures
 * do not grow it without bound. Unreachable objects are pruned only after an hour: a capture
 * running at the same time writes objects no ref holds yet, and those must survive. Never throws.
 */
export async function collectCheckpointGarbage(exec: Exec, place: CheckpointPlace): Promise<void> {
  if (collecting.has(place.gitDir)) return

  collecting.add(place.gitDir)

  try {
    const counted = await exec(git(place, ["count-objects", "-v"]))

    if (looseObjectCount(counted) <= LOOSE_OBJECT_LIMIT) return

    await exec(git(place, ["gc", "--quiet", "--prune=1.hour.ago"]), { timeoutMs: GC_TIMEOUT_MS })
  } catch (cause) {
    console.warn(`Checkpoint cleanup failed: ${errorMessage(cause, "unknown")}`)
  } finally {
    collecting.delete(place.gitDir)
  }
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

/**
 * What a turn captured before it ran: the commit, the chat's base, and the ref holding the
 * commit when the turn has an id.
 */
export interface Checkpoint {
  before: string
  base: string
  ref?: CheckpointRef
}

/** How long a turn waits for its before-capture; past it the turn runs without a checkpoint. */
export const BEGIN_CHECKPOINT_TIMEOUT_MS = 2 * 60_000

/** Resolves `work`, or null once `signal` aborts, whether or not the exec heeded the signal. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null)

  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(null)

    signal.addEventListener("abort", onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort))
  })
}

/**
 * Captures the folder before a turn and makes sure the chat has a base. With `turn`, the capture
 * is kept as {@link turnRef} until the turn ends (and after, if it changed files). Null when git is
 * missing or fails, when `signal` aborts (the turn was stopped), or when the capture takes longer
 * than {@link BEGIN_CHECKPOINT_TIMEOUT_MS}, so a turn never fails or hangs over its checkpoint.
 */
export async function beginCheckpoint(
  exec: Exec,
  place: CheckpointPlace,
  chat: string,
  turn?: number,
  signal?: AbortSignal,
  timeoutMs: number = BEGIN_CHECKPOINT_TIMEOUT_MS,
): Promise<Checkpoint | null> {
  const deadline = AbortSignal.timeout(timeoutMs)
  const bound = signal ? AbortSignal.any([signal, deadline]) : deadline
  // Every command is stopped once the bound aborts, when the exec supports it.
  const run: Exec = (argv, limit) => exec(argv, { ...limit, signal: bound })

  return untilAborted(captureBefore(run, place, chat, turn), bound).catch(() => null)
}

/** {@link beginCheckpoint}'s work, unbounded; throws when git fails. */
async function captureBefore(
  exec: Exec,
  place: CheckpointPlace,
  chat: string,
  turn: number | undefined,
): Promise<Checkpoint> {
  await ensureRepo(exec, place)

  const before = await capture(exec, place)
  const ref = chatRef(chat)

  // A chat first captured under the other prefix keeps its original base.
  await adoptAlternateRef(exec, place, ref)

  const base = await exec(git(place, ["rev-parse", "--verify", "--quiet", ref])).then(
    (id) => id.trim(),
    async () => {
      await exec(git(place, ["update-ref", ref, before]))

      return before
    },
  )

  const checkpoint: Checkpoint = { before, base }

  if (!isUndefined(turn)) {
    checkpoint.ref = turnRef(chat, turn)
    await exec(git(place, ["update-ref", checkpoint.ref, before]))
  }

  return checkpoint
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

    // Only the first two tabs separate fields; with `-z` a path keeps any tabs it has.
    const firstTab = head.indexOf("\t")
    const secondTab = firstTab < 0 ? -1 : head.indexOf("\t", firstTab + 1)

    if (secondTab < 0) {
      at++

      continue
    }

    const added = head.slice(0, firstTab)
    const removed = head.slice(firstTab + 1, secondTab)
    const inline = head.slice(secondTab + 1)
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

  // An exec that cannot hold a huge patch rejects; the files above still count.
  const full = await exec(
    git(place, ["diff", "--no-color", "--no-ext-diff", "--find-renames", ...range]),
    { maxBytes: MAX_PATCH_BYTES },
  ).catch(() => null)
  const truncated = full === null || overPatchLimit(full)

  return { files, patch: truncated ? "" : full, truncated }
}

/** Whether `patch` takes more than {@link MAX_PATCH_BYTES} as UTF-8. */
function overPatchLimit(patch: string): boolean {
  // A UTF-16 unit takes one to three UTF-8 bytes, so most patches need no encoding to decide.
  if (patch.length > MAX_PATCH_BYTES) return true

  if (patch.length * 3 <= MAX_PATCH_BYTES) return false

  return new TextEncoder().encode(patch).byteLength > MAX_PATCH_BYTES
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
    const uncovered = await nestedRepos(exec, place)
    const turn = await diffBetween(exec, place, checkpoint.before, after)

    // Off the turn's path: the next capture can run beside it.
    void collectCheckpointGarbage(exec, place)

    if (turn.files.length === 0) {
      // Nothing to revert: the turn's ref would only keep a capture alive.
      if (checkpoint.ref) await exec(git(place, ["update-ref", "-d", checkpoint.ref]))

      return null
    }

    const chat = await diffBetween(exec, place, checkpoint.base, after)

    const event: ChangesEvent = {
      type: "changes",
      files: turn.files,
      patch: turn.patch,
      chatFiles: chat.files,
      chatPatch: chat.patch,
    }

    if (turn.truncated || chat.truncated) event.truncated = true

    if (checkpoint.ref) event.turnRef = checkpoint.ref

    if (uncovered.length > 0) event.uncovered = uncovered

    return event
  } catch (cause) {
    // A failed diff costs the changes view, never the turn.
    console.warn(`Checkpoint diff failed: ${errorMessage(cause, "unknown")}`)

    return null
  }
}

/** Paths in `--name-status -z --no-renames` output whose status letter is one of `codes`. Pure. */
export function countStatus(statuses: string, codes: string): number {
  const fields = statuses.split("\0")
  let count = 0

  for (let at = 0; at + 1 < fields.length; at += 2) {
    if (codes.includes(fields[at]?.charAt(0) || "?")) count++
  }

  return count
}

/**
 * Puts the bot's folder back to a checkpoint (`ref`): files changed since are written back, files
 * created since are removed, and excluded paths (dependencies, builds, Vex's own) and nested git
 * repositories (named in `uncovered`) stay as they are. The folder as it was just before is kept as {@link UNDO_REF}, so restoring that undoes
 * this one. Throws when the checkpoint is gone or git fails.
 */
export async function restoreCheckpoint(
  exec: Exec,
  place: CheckpointPlace,
  ref: CheckpointRef,
): Promise<RestoreResult> {
  const vexUndo = "refs/vex/undo"
  const readRef = (name: string) =>
    exec(git(place, ["rev-parse", "--verify", "--quiet", name])).then(
      (id) => id.trim(),
      () => null,
    )
  const previousVexUndo = await readRef(vexUndo)
  const previousUndo = await readRef(UNDO_REF)

  if ((ref === UNDO_REF || ref === vexUndo) && previousVexUndo !== null) {
    if (previousUndo !== null && previousUndo !== previousVexUndo) {
      throw new Error("Two different undo checkpoints exist; neither was changed")
    }
  }

  const alternate = alternateRefOf(ref)

  const target = await exec(
    git(place, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]),
  ).then(
    (id) => id.trim(),
    async () => {
      if (alternate === null) throw new Error("That checkpoint is no longer kept")

      return exec(git(place, ["rev-parse", "--verify", "--quiet", `${alternate}^{commit}`])).then(
        async (id) => {
          const commit = id.trim()

          // Leave an older runner a usable name after this runner restores a Vex-only turn.
          if (ref.startsWith("refs/kriya/turns/") && alternate.startsWith("refs/vex/turns/")) {
            await exec(git(place, ["update-ref", ref, commit, ""]))
          }

          return commit
        },
        () => {
          throw new Error("That checkpoint is no longer kept")
        },
      )
    },
  )

  const current = await capture(exec, place)
  const uncovered = await nestedRepos(exec, place)

  await exec(git(place, ["update-ref", UNDO_REF, current, previousUndo ?? ""]))

  let statuses: string

  try {
    statuses = await exec(
      git(place, ["diff", "--name-status", "-z", "--no-renames", current, target]),
    )

    // A two-tree switch from the capture just taken, whose tree the index now holds: git writes the
    // target's files, removes the capture's extras, and leaves every path outside both trees alone.
    await exec(git(place, ["read-tree", "-m", "-u", current, target]))
  } catch (cause) {
    const rollback =
      previousUndo === null
        ? ["update-ref", "-d", UNDO_REF, current]
        : ["update-ref", UNDO_REF, previousUndo, current]

    await exec(git(place, rollback))

    throw cause
  }

  if (previousVexUndo !== null)
    await exec(git(place, ["update-ref", "-d", vexUndo, previousVexUndo]))

  const result: RestoreResult = {
    restored: countStatus(statuses, "AMT"),
    removed: countStatus(statuses, "D"),
  }

  // A nested repository's files were never captured, so the restore cannot have put them back.
  if (uncovered.length > 0) result.uncovered = uncovered

  return result
}
