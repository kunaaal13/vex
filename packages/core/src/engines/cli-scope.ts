import type { ToolKind } from "@agentclientprotocol/sdk"
import { isString } from "@vex/core/utils/guards"
import { z } from "zod"

/** Scopes longer than this are kept as a hash, so the rule key fits `SetRuleInput` (100). */
const MAX_SCOPE = 80

/** A short, stable hash for long scopes (FNV-1a, 32-bit, hex). */
function hash(text: string): string {
  let value = 0x811c9dc5

  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 0x01000193) >>> 0
  }

  return value.toString(16).padStart(8, "0")
}

/** How much of a long scope's start and end stay readable around its hash. */
const KEPT_HEAD = 30
const KEPT_TAIL = 38

/**
 * `text` with runs of whitespace collapsed, capped at {@link MAX_SCOPE}. A longer one keeps its
 * start and end around a hash of the whole (`src/a/…/file.ts#<hash>`), so it still reads as what
 * it is, a path keeps the start that says where it lives, and two long scopes never share a key.
 */
function capped(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim()

  if (normalized.length <= MAX_SCOPE) return normalized

  return `${normalized.slice(0, KEPT_HEAD)}…${normalized.slice(-KEPT_TAIL)}#${hash(normalized)}`
}

/** A field that reads as null when missing or of another type. */
const loose = <T extends z.ZodType>(schema: T) => schema.nullish().catch(null)

/** The parts of a CLI tool call's raw input that name what it touches. */
const CliToolInput = z.object({
  command: loose(z.union([z.string(), z.array(z.string())])),
  file_path: loose(z.string()),
  path: loose(z.string()),
  notebook_path: loose(z.string()),
})

type CliToolInput = z.output<typeof CliToolInput>

/** The command a CLI wants to run, from its raw input (`command` as a string or an argv). */
function commandOf(input: CliToolInput | undefined): string | null {
  const command = input?.command

  if (isString(command)) return command

  return command ? command.join(" ") : null
}

/** The file a CLI wants to change: the call's first location, else a path in its raw input. */
function pathOf(input: CliToolInput | undefined, location: string | null): string | null {
  if (location) return location

  for (const key of ["file_path", "path", "notebook_path"] as const) {
    const value = input?.[key]

    if (value) return value
  }

  return null
}

/** A Windows drive (`C:\\`) or UNC (`\\\\server`) path, whose separators may be either slash. */
const WINDOWS_ROOT = /^(?:[a-z]:(?:[\\/]|$)|\\\\|\/\/)/iu

/** The path's segments with `.` dropped and `..` applied; null when `..` climbs above the start. */
function resolved(parts: readonly string[]): string[] | null {
  const segments: string[] = []

  for (const part of parts) {
    if (part === "" || part === ".") continue

    if (part !== "..") {
      segments.push(part)
      continue
    }

    if (segments.length === 0) return null

    segments.pop()
  }

  return segments
}

/**
 * `path` relative to `cwd` when it resolves inside it; otherwise the resolved absolute path. `.`
 * and `..` are applied first, so `/p/sub/../../etc/x` with cwd `/p` is `/etc/x`, and a relative
 * path that climbs out of `cwd` comes back absolute. A drive or UNC path is compared without case
 * against a Windows `cwd`, and is always outside a POSIX one. With no `cwd`, the path stays as
 * given. Pure.
 */
export function relativeTo(path: string, cwd: string): string {
  if (!cwd) return path

  const windows = WINDOWS_ROOT.test(cwd)

  if (WINDOWS_ROOT.test(path) && !windows) return path

  if (path.startsWith("~") || path.startsWith("$") || path.startsWith("%")) return path

  const separator = windows ? /[\\/]+/u : /\/+/u
  const base = resolved(cwd.split(separator)) ?? []
  const absolute = windows ? WINDOWS_ROOT.test(path) : path.startsWith("/")
  const parts = absolute ? path.split(separator) : [...base, ...path.split(separator)]
  const target = resolved(parts)

  // A path that climbs above the filesystem root names nothing real; keep it as written.
  if (!target) return path

  const same = (left: string, right: string) =>
    windows ? left.toLowerCase() === right.toLowerCase() : left === right
  const inside =
    target.length > base.length &&
    base.every((segment, index) => same(segment, target[index] ?? ""))

  if (inside) return target.slice(base.length).join("/")

  // Outside: a POSIX path comes back resolved and rooted; a Windows one as written, which the
  // classifier reads as outside by its root or by the `..` that climbs out.
  return windows ? path : `/${target.join("/")}`
}

/**
 * What exactly a CLI permission ask is for, so "Always allow" covers that and nothing wider: the
 * exact command for `execute`, the exact file for reads, edits and deletes, else the exact title. The
 * action class is `cli:<kind>:<scope>`. Pure.
 */
export function cliScope(input: {
  kind: ToolKind
  title: string
  rawInput: unknown
  location: string | null
  cwd: string
}): string {
  const rawInput = CliToolInput.safeParse(input.rawInput).data

  if (input.kind === "execute") {
    const command = commandOf(rawInput)

    if (command) return capped(command)
  }

  // A read is scoped to its file too, so the gate can tell a read in the project from one outside.
  const namesFile =
    input.kind === "edit" ||
    input.kind === "delete" ||
    input.kind === "move" ||
    input.kind === "read"

  if (namesFile) {
    const path = pathOf(rawInput, input.location)

    if (path) return capped(relativeTo(path, input.cwd))
  }

  return capped(input.title)
}

/** The action class for a CLI ask: `cli:<kind>:<scope>`. */
export function cliActionClass(kind: ToolKind, scope: string): string {
  return `cli:${kind}:${scope}`
}
