import type { ToolKind } from "@agentclientprotocol/sdk"
import { hasKey, isArray, isString } from "@kriyabot/shared/guards"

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

/** The command a CLI wants to run, from its raw input (`command` as a string or an argv). */
function commandOf(input: unknown): string | null {
  const command = hasKey(input, "command") ? input.command : null

  if (isString(command)) return command

  if (isArray(command) && command.every(isString)) return command.join(" ")

  return null
}

/** The file a CLI wants to change: the call's first location, else a path in its raw input. */
function pathOf(input: unknown, location: string | null): string | null {
  if (location) return location

  for (const key of ["file_path", "path", "notebook_path"] as const) {
    const value = hasKey(input, key) ? input[key] : null

    if (isString(value) && value) return value
  }

  return null
}

/** `path` relative to `cwd` when it is inside it; otherwise as given (absolute stays absolute). */
function relativeTo(path: string, cwd: string): string {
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
  if (input.kind === "execute") {
    const command = commandOf(input.rawInput)

    if (command) return capped(command)
  }

  const changesFiles = input.kind === "edit" || input.kind === "delete" || input.kind === "move"

  if (changesFiles) {
    const path = pathOf(input.rawInput, input.location)

    if (path) return capped(relativeTo(path, input.cwd))
  }

  return capped(input.title)
}

/** The action class for a CLI ask: `cli:<kind>:<scope>`. */
export function cliActionClass(kind: ToolKind, scope: string): string {
  return `cli:${kind}:${scope}`
}
