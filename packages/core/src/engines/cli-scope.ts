import type { ToolKind } from "@agentclientprotocol/sdk"
import { isString } from "@vex/core/shared/guards"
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

/** `text` with runs of whitespace collapsed, capped at {@link MAX_SCOPE} (else `#<hash>`). */
function capped(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim()

  return normalized.length > MAX_SCOPE ? `#${hash(normalized)}` : normalized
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

/** `path` relative to `cwd` when it is inside it; otherwise as given (absolute stays absolute). */
export function relativeTo(path: string, cwd: string): string {
  const root = cwd.endsWith("/") ? cwd : `${cwd}/`

  return path.startsWith(root) ? path.slice(root.length) : path
}

/**
 * What exactly a CLI permission ask is for, so "Always allow" covers that and nothing wider: the
 * exact command for `execute`, the exact file for edits and deletes, else the exact title. The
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

  const changesFiles = input.kind === "edit" || input.kind === "delete" || input.kind === "move"

  if (changesFiles) {
    const path = pathOf(rawInput, input.location)

    if (path) return capped(relativeTo(path, input.cwd))
  }

  return capped(input.title)
}

/** The action class for a CLI ask: `cli:<kind>:<scope>`. */
export function cliActionClass(kind: ToolKind, scope: string): string {
  return `cli:${kind}:${scope}`
}
