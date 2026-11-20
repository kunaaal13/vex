import { execFile } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import {
  closeSync,
  fstatSync,
  constants,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  opendirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve as resolvePath,
  sep,
} from "node:path"
import { promisify } from "node:util"

import { type ObsidianAction, VaultFile } from "@vex/core/plugins/obsidian"
import { hasKey } from "@vex/core/utils/guards"
import { z } from "zod"

import { projectFolder } from "./projects/project"

/**
 * Scoped Obsidian vault filesystem work on the runner. Every path comes from the core
 * `VaultFile` schema; this module rechecks containment, symlinks and hard links against the real
 * vault before touching the disk, and returns only bounded plain text or JSON.
 */

/** The config folder marks a vault and holds Obsidian’s link update preference. */
const CONFIG_DIR = ".obsidian"

/** A note larger than this is not read through Vex (matches the core `Content` ceiling). */
const MAX_NOTE_BYTES = 48_000

/** Search budgets: a bounded walk, bounded reads, bounded results. */
const MAX_SEARCH_MS = 2_000
const MAX_SEARCH_FILES = 500
const MAX_SEARCH_BYTES = 2_000_000
const MAX_SEARCH_OUTPUT = 24_000
const MAX_SEARCH_FILE_BYTES = 200_000
const MAX_SEARCH_DEPTH = 12
const MAX_SEARCH_ENTRIES = 10_000
const runCli = promisify(execFile)

function revisionOf(content: string): string {
  return createHash("sha256").update(content).digest("hex")
}

/** The minimum shape of a JSON Canvas file; a spec-valid note always passes. */
const JsonCanvas = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string().min(1),
        type: z.string().min(1),
        x: z.number().finite(),
        y: z.number().finite(),
        width: z.number().finite(),
        height: z.number().finite(),
      }),
    )
    .max(5_000),
  edges: z
    .array(
      z.object({
        id: z.string().min(1),
        fromNode: z.string().min(1),
        toNode: z.string().min(1),
      }),
    )
    .max(10_000)
    .optional(),
})

/** `.md` and `.base` stay raw; `.canvas` must at least be a bounded JSON Canvas document. */
function validateNote(path: string, content: string): void {
  if (!/\.canvas$/i.test(path)) return

  let raw: unknown

  try {
    raw = JSON.parse(content)
  } catch {
    throw new Error("A canvas note must contain valid JSON Canvas JSON")
  }

  if (!JsonCanvas.safeParse(raw).success) {
    throw new Error("A canvas note needs nodes with ids, types and numeric geometry")
  }
}

/** The vault's real root, after the same home-containment check any project folder gets. */
function vaultRoot(path: string, home: string): string {
  const root = projectFolder(path, home)
  const config = join(root, CONFIG_DIR)
  const info = lstatSync(config, { throwIfNoEntry: false })

  if (!info || !info.isDirectory()) {
    throw new Error("This folder is not an Obsidian vault: it has no .obsidian folder.")
  }

  return root
}

/**
 * A vault-relative file's real target. Existing components are checked for links, hidden names and
 * extra hard links; a missing component ends the walk (its parent will be created on a write).
 */
function targetPath(root: string, file: string): string {
  const parts = file.split("/")

  if (
    parts.some(
      (part) =>
        part === "" ||
        part.startsWith(".") ||
        part.includes("\\") ||
        part.includes(":") ||
        part.includes("\0"),
    )
  ) {
    throw new Error("Refused an unsafe vault path")
  }

  const target = resolvePath(root, ...parts)
  const inside = relative(root, target)

  if (!inside || inside.startsWith("..") || isAbsolute(inside)) {
    throw new Error("Refused a path outside the vault")
  }

  let cursor = root

  for (const part of parts) {
    cursor = join(cursor, part)
    const info = lstatSync(cursor, { throwIfNoEntry: false })

    if (!info) break

    if (info.isSymbolicLink()) throw new Error("Refused a link inside the vault")

    if (part.startsWith(".")) throw new Error("Refused a hidden path")

    if (info.isFile() && info.nlink > 1) throw new Error("Refused a hard-linked note")

    if (!info.isFile() && !info.isDirectory()) throw new Error("Refused a special file")
  }

  return target
}

/** Creates the missing folders of `file` under `root`, one checked component at a time. */
function ensureFolders(root: string, file: string): void {
  let cursor = root

  for (const part of relative(root, dirname(file)).split(sep)) {
    if (!part) continue

    cursor = join(cursor, part)
    const info = lstatSync(cursor, { throwIfNoEntry: false })

    if (!info) mkdirSync(cursor)
    else if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error("Refused an unsafe vault folder")
    }
  }
}

/** Stages the full file before publishing it. Create fails if the destination already exists. */
function writeNote(target: string, content: string, operation: "create" | "replace"): void {
  const temporary = join(dirname(target), `.vex-note-${randomUUID()}.tmp`)
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
  const file = openSync(temporary, flags, 0o600)

  try {
    try {
      writeFileSync(file, content)
    } finally {
      closeSync(file)
    }

    if (operation === "create") linkSync(temporary, target)
    else renameSync(temporary, target)
  } finally {
    rmSync(temporary, { force: true })
  }
}

/** Opens a single regular file without following a link or reading a growing file unboundedly. */
function readBounded(file: string, limit: number): string {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)

  try {
    const info = fstatSync(fd)

    if (!info.isFile() || info.nlink !== 1) throw new Error("Refused an unsafe vault file")

    if (info.size > limit) throw new Error("That file is too large to read through Vex")

    const bytes = Buffer.alloc(info.size + 1)
    const length = readSync(fd, bytes, 0, bytes.length, 0)

    if (length !== info.size)
      throw new Error("The file changed while it was being read. Try again.")

    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes.subarray(0, length),
    )
  } finally {
    closeSync(fd)
  }
}

function existingNote(root: string, file: string): { target: string; content: string } {
  const target = targetPath(root, file)

  return { target, content: readBounded(target, MAX_NOTE_BYTES) }
}

/** Bounded filename and content search. The empty query lists paths without opening their files. */
function search(root: string, needle: string): string {
  const matches: string[] = []
  const deadline = Date.now() + MAX_SEARCH_MS
  const wanted = needle.toLowerCase()
  let bytes = 0
  let outputBytes = 0
  let entries = 0
  let truncated = false

  const walk = (folder: string, depth: number): void => {
    if (depth > MAX_SEARCH_DEPTH) {
      truncated = true

      return
    }

    const dir = opendirSync(folder)

    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        entries += 1

        if (
          matches.length >= MAX_SEARCH_FILES ||
          outputBytes >= MAX_SEARCH_OUTPUT ||
          bytes >= MAX_SEARCH_BYTES ||
          entries > MAX_SEARCH_ENTRIES ||
          Date.now() > deadline
        ) {
          truncated = true

          break
        }

        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue

        const child = join(folder, entry.name)

        if (entry.isDirectory()) {
          walk(child, depth + 1)
          continue
        }

        const name = relative(root, child).split(sep).join("/")

        if (!entry.isFile() || !VaultFile.safeParse(name).success) continue

        const info = lstatSync(child, { throwIfNoEntry: false })

        if (!info?.isFile() || info.nlink !== 1) continue

        if (name.toLowerCase().includes(wanted)) {
          matches.push(name)
          outputBytes += Buffer.byteLength(JSON.stringify(name), "utf8") + 1
          continue
        }

        if (info.size > MAX_SEARCH_FILE_BYTES || info.size > MAX_SEARCH_BYTES - bytes) {
          truncated = true
          continue
        }

        bytes += Math.max(info.size, 1)

        try {
          if (readBounded(child, info.size).toLowerCase().includes(wanted)) {
            matches.push(name)
            outputBytes += Buffer.byteLength(JSON.stringify(name), "utf8") + 1
          }
        } catch {
          // A file can change or disappear while Sync is updating the vault.
          truncated = true
        }
      }
    } finally {
      dir.closeSync()
    }
  }

  walk(root, 0)

  return JSON.stringify({ paths: matches.toSorted(), truncated })
}

/** Obsidian can rewrite backlinks anywhere in the vault when a note moves. */
function checkBacklinkScope(root: string): void {
  const folders = [root]
  const deadline = Date.now() + MAX_SEARCH_MS
  let count = 0

  for (const folder of folders) {
    const dir = opendirSync(folder)

    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        count += 1

        if (count > MAX_SEARCH_ENTRIES || Date.now() > deadline) {
          throw new Error(
            "Vex could not check this vault for linked files. Move the note in Obsidian.",
          )
        }

        if (entry.name.startsWith(".")) continue

        const child = join(folder, entry.name)
        const info = lstatSync(child)

        if (info.isSymbolicLink() || (info.isFile() && info.nlink !== 1)) {
          throw new Error("This vault has linked files. Move the note in Obsidian.")
        }

        if (info.isDirectory()) folders.push(child)
      }
    } finally {
      dir.closeSync()
    }
  }
}

/** Obsidian resolves its own links. Confirm the CLI's selected vault and link setting first. */
async function moveInObsidian(
  root: string,
  action: Extract<ObsidianAction, { kind: "move" }>,
): Promise<string> {
  const executable =
    process.platform === "darwin" &&
    existsSync("/Applications/Obsidian.app/Contents/MacOS/obsidian-cli")
      ? "/Applications/Obsidian.app/Contents/MacOS/obsidian-cli"
      : "obsidian"
  const vault = `vault=${basename(root)}`
  const options = { cwd: root, timeout: 8_000, maxBuffer: 16_384, windowsHide: true }
  const run = async (...args: string[]) => {
    try {
      const { stdout } = await runCli(executable, [vault, ...args], options)

      return stdout.trim()
    } catch {
      throw new Error("Enable Obsidian CLI and open this vault in Obsidian to move files.")
    }
  }

  if ((await run("vault", "info=path")) !== root) {
    throw new Error(
      "Obsidian CLI did not select the connected vault. Open it in Obsidian and try again.",
    )
  }

  let settings: unknown

  try {
    settings = JSON.parse(readBounded(join(root, CONFIG_DIR, "app.json"), MAX_NOTE_BYTES))
  } catch {
    settings = null
  }

  if (!hasKey(settings, "alwaysUpdateLinks") || settings.alwaysUpdateLinks !== true) {
    throw new Error("Turn on Automatically update internal links in Obsidian before moving notes.")
  }

  const { target, content } = existingNote(root, action.path)
  const revision = revisionOf(content)

  if (revision !== action.revision)
    throw new Error("That file changed. Read it again before moving it.")

  const destination = targetPath(root, action.to)

  if (lstatSync(destination, { throwIfNoEntry: false }))
    throw new Error("A file already exists at the destination.")

  if (!lstatSync(dirname(destination), { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Create the destination folder in the vault before moving this file.")
  }

  if (extname(action.path).toLowerCase() !== extname(action.to).toLowerCase()) {
    throw new Error("Keep the file extension when moving a file.")
  }

  checkBacklinkScope(root)
  await run("move", `path=${action.path}`, `to=${action.to}`)

  if (existsSync(target) || !lstatSync(destination, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(
      "Obsidian did not confirm the move. Check the source and destination before retrying.",
    )
  }

  return JSON.stringify({ path: action.to })
}

/**
 * Runs one core-validated vault action against `path` (a vault under `home`) and returns its
 * bounded answer: a path, a revision, a JSON string, or a refusal. `home` is a seam for tests.
 */
export async function runObsidianAction(
  path: string,
  action: ObsidianAction,
  home = homedir(),
): Promise<string> {
  const root = vaultRoot(path, home)

  if (action.kind !== "inspect" && root !== path) {
    throw new Error("The vault folder has moved. Connect it again from Settings → Plugins.")
  }

  if ("content" in action && Buffer.byteLength(action.content, "utf8") > MAX_NOTE_BYTES) {
    throw new Error("This file is too large to save through Vex.")
  }

  switch (action.kind) {
    case "inspect": {
      return root
    }

    case "search": {
      return search(root, action.query)
    }

    case "read": {
      const { content } = existingNote(root, action.path)
      const revision = revisionOf(content)

      return JSON.stringify({ revision, content })
    }

    case "create": {
      const target = targetPath(root, action.path)
      const revision = revisionOf(action.content)

      if (existsSync(target)) throw new Error("A note already exists at that path")

      validateNote(action.path, action.content)
      ensureFolders(root, target)
      writeNote(target, action.content, "create")

      return revision
    }

    case "replace": {
      const { target, content } = existingNote(root, action.path)
      const current = revisionOf(content)

      if (current !== action.revision) {
        throw new Error("That note changed since you opened it. Reopen it and try again.")
      }

      const revision = revisionOf(action.content)

      validateNote(action.path, action.content)
      writeNote(target, action.content, "replace")

      return revision
    }

    case "move":
      return moveInObsidian(root, action)

    default:
      throw new Error("Unsupported vault action.")
  }
}
