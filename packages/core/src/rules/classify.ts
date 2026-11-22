import { ExecutorMcpCall } from "@vex/core/connectors/mcp/schema"
import type { ActionCategory, ActionRisk } from "@vex/core/protocol/permissions"
import type { ToolDef } from "@vex/core/tools/schema"
import {
  hasKey,
  isArray,
  isBoolean,
  isNumber,
  isObject,
  isString,
  isUndefined,
} from "@vex/core/utils/guards"
import { type JsonValue, toJsonValue } from "@vex/core/utils/json"
import { isPrivateHost } from "@vex/core/utils/private-host"

import { clip as clipText, oneLine } from "../utils/text"

/** Where a proposed action comes from. */
export type ActionSource = "builtin" | "mcp" | "cli" | "browser"

/** Normalized, non-technical summary and risk profile of a tool or CLI call. */
export interface ActionDescriptor {
  toolName: string
  label: string
  source: ActionSource
  serverName: string | null
  cliKind: string | null
  cliScope: string | null
  category: ActionCategory
  risk: ActionRisk
  reversible: boolean
  isInternalHousekeeping: boolean
  summary: string
  targetHint: string | null
  untrustedRiskFlags: readonly string[]
}

/** Optional CLI metadata when normalizing an ACP permission request. */
export interface CliClassificationHint {
  kind: string
  scope: string
}

const INTERNAL_SAFE_TOOLS = new Set([
  "memory_read",
  "memory_search",
  "memory_write",
  "memory_note",
  "memory_forget",
  "was_reported",
  "mark_reported",
  "history_search",
  "history_read",
  "skill_read",
  "notify_me",
  "engine_status",
  "show",
  "suggest_replies",
  "react",
  "pin_message",
  "render_html",
  "html_preview",
  "file_create",
  "routine_report_failure",
  "commitment_list",
  "commitment_update",
  "commitment_report",
  "desk_post",
  "list_secrets",
  "setup_overview",
  "bot_details",
  "bot_chat_read",
  "bot_diagnose",
  "chats_find_old",
  "services_list",
  "templates_list",
  "people_list",
  "message_bot",
])

const READ_SAFE_TOOLS = new Set([
  "web_search",
  "web_fetch",
  "url_check",
  "browser_open",
  "browser_snapshot",
  "browser_screenshot",
])

/** Tools whose arguments carry a URL that will be fetched or opened. */
const URL_TOOL_NAMES = new Set(["web_fetch", "browser_open", "secret_fetch", "url_check"])

const FINANCIAL_WORDS = new Set([
  "buy",
  "purchase",
  "pay",
  "payment",
  "checkout",
  "charge",
  "transfer",
  "wire",
  "invoice",
  "subscribe",
  "subscription",
  "billing",
  "refund",
  "order",
  "donate",
  "withdraw",
  "deposit",
])

const DESTRUCTIVE_WORDS = new Set([
  "delete",
  "remove",
  "rm",
  "rmdir",
  "unlink",
  "drop",
  "purge",
  "destroy",
  "wipe",
  "truncate",
  "erase",
  "trash",
  "revoke",
  "terminate",
  "kill",
  "cancel",
  "disconnect",
  "reset",
  "clear",
  "force",
])

const COMMUNICATION_WORDS = new Set([
  "send",
  "email",
  "mail",
  "reply",
  "forward",
  "dm",
  "message",
  "sms",
  "whatsapp",
  "telegram",
  "slack",
  "discord",
  "imessage",
  "comment",
  "notify",
  "invite",
])

const PUBLISHING_WORDS = new Set([
  "publish",
  "deploy",
  "release",
  "post",
  "tweet",
  "share",
  "merge",
  "push",
  "upload",
  "broadcast",
  "public",
])

const SYSTEM_WORDS = new Set([
  "exec",
  "execute",
  "bash",
  "shell",
  "command",
  "run",
  "sudo",
  "chmod",
  "chown",
  "ssh",
  "scp",
  "install",
  "uninstall",
  "eval",
  "credential",
  "password",
  "secret",
  "token",
])

const PURE_READ_START_WORDS = new Set([
  "get",
  "list",
  "search",
  "read",
  "fetch",
  "find",
  "query",
  "describe",
  "show",
  "view",
  "lookup",
  "count",
  "retrieve",
  "browse",
  "inspect",
  "check",
])

const MUTATING_ARGUMENT_WORDS = new Set([
  ...FINANCIAL_WORDS,
  ...DESTRUCTIVE_WORDS,
  ...COMMUNICATION_WORDS,
  ...PUBLISHING_WORDS,
  "create",
  "update",
  "write",
  "edit",
  "modify",
  "patch",
  "insert",
  "upsert",
  "save",
  "submit",
  "add",
  "set",
  "put",
  "move",
  "rename",
  "archive",
  "approve",
  "reject",
  "assign",
  "grant",
  "enable",
  "disable",
  "toggle",
])

/**
 * A tool that runs another tool: Composio's session serves these, and the action it performs is
 * named in the arguments (`tool_slug` and its own `arguments`) rather than in the tool's name.
 * Composio serves the names in upper case, and the MCP listing keeps that case, so it is matched
 * without case: a missed match would gate a whole multi-action call as one opaque tool.
 */
const ROUTER_TOOL = /^composio_(?:multi_)?execute_tool$/i

/** The array fields a router call names several actions in, each entry a slug or `{tool_slug}`. */
const ROUTER_ACTION_LISTS = ["tools", "tool_slugs"] as const

/**
 * Composio's session meta tools that run code of the caller's choosing in its remote sandbox,
 * against the accounts connected to the session. They are not routers: nothing in the arguments
 * names an app action, and the effect is the code itself, so they are judged as code execution.
 */
const SANDBOX_TOOL = /^composio_remote_(?:workbench|bash_tool)$/i

/** The argument fields that name who or where a message goes, in every spelling a toolkit uses. */
const ADDRESS_KEYS = [
  "to",
  "cc",
  "bcc",
  "recipient",
  "recipients",
  "recipient_email",
  "extra_recipients",
  "chat_id",
  "channel",
] as const

/** The argument fields that name what a call reaches, as the consent card and a rule read them. */
const TARGET_HINT_KEYS = [
  ...ADDRESS_KEYS,
  "email",
  "url",
  "path",
  "file_path",
  "bot",
  "room",
  "service",
  "name",
  "title",
] as const

/** How severe a category is, so several composed actions are judged by their worst. */
const CATEGORY_SEVERITY = new Map<ActionCategory, number>([
  ["read_only", 0],
  ["local_work", 0],
  ["general", 1],
  ["browser_interaction", 2],
  ["system_or_credentials", 3],
  ["publishing_or_sharing", 4],
  ["external_communication", 5],
  ["financial_or_commitment", 6],
  ["destructive_or_irreversible", 7],
])

/** How severe a risk is, the gate's own scale. */
const RISK_SEVERITY = new Map<ActionRisk, number>([
  ["safe", 0],
  ["moderate", 1],
  ["high", 2],
  ["critical", 3],
])

/** Splits an identifier or command into lowercase alphanumeric tokens. */
export function splitWords(text: string): string[] {
  return text
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function readableName(name: string): string {
  const [server, tool] = name.includes("__") ? name.split("__", 2) : [null, name]
  const cleanTool = (tool ?? name).replaceAll(/[_-]+/g, " ").trim()

  return server ? `${cleanTool} on ${server}` : cleanTool
}

function serverFromDef(def: ToolDef): string | null {
  if (def.origin.kind === "mcp") {
    return def.name.includes("__") ? (def.name.split("__", 2)[0] ?? null) : def.origin.serverId
  }

  return null
}

function sourceOf(def: ToolDef, cli?: CliClassificationHint): ActionSource {
  if (cli) return "cli"

  if (def.origin.kind === "mcp") return "mcp"

  if (def.name.startsWith("browser_")) return "browser"

  return "builtin"
}

/** A URL written inside a longer string, as an argument sometimes carries one. */
const URL_IN_TEXT = /[a-z][a-z0-9+.-]*:\/\/[^\s"'\\]+/gi

/** Every string value an input carries, at any depth up to a sane nesting limit. Pure. */
function stringValues(input: JsonValue, depth = 0): string[] {
  if (depth > 6) return []

  if (isString(input)) return [input]

  if (isArray(input)) return input.flatMap((item) => stringValues(item, depth + 1))

  if (isObject(input))
    return Object.values(input).flatMap((value) => stringValues(value, depth + 1))

  return []
}

function stringField(input: JsonValue, keys: readonly string[]): string | null {
  if (!isObject(input)) return null

  for (const key of keys) {
    const value = input[key]

    if (isString(value) && value.trim()) return value.trim()

    if (isArray(value)) {
      const items = value.filter((item): item is string => isString(item) && item.trim() !== "")

      if (items.length > 0) return items.join(", ")
    }
  }

  return null
}

function commandFromInput(input: JsonValue): string | null {
  if (!isObject(input) || !hasKey(input, "command")) return null

  if (isString(input.command)) return input.command.trim()

  if (isArray(input.command)) {
    const parts = input.command.filter((part): part is string => isString(part))

    return parts.length > 0 ? parts.join(" ") : null
  }

  return null
}

/** One app action a router call performs, named the way an MCP server names its own tools. */
export interface ComposedAction {
  /** `server__action`, derived from the router's arguments and lowercased like a tool name. */
  name: string
  /** The action's own arguments, which is what it will actually do. */
  input: JsonValue
}

/**
 * The app actions a router call performs, when the tool is one that runs another tool: Composio's
 * session serves `COMPOSIO_EXECUTE_TOOL` and `COMPOSIO_MULTI_EXECUTE_TOOL`, whose arguments name
 * the action (`tool_slug` and its own `arguments`, or a `tools[]` of both). Every shape the
 * arguments fill is read, and `"unnamed"` is such a call that does not say what it runs, whether
 * because it names nothing or because one of its entries cannot be read: the gate refuses it
 * rather than guess. Null when the call is not a router. Pure.
 */
export function composedActionsOf(
  def: ToolDef,
  input: JsonValue,
): ComposedAction[] | "unnamed" | null {
  if (def.origin.kind !== "mcp") return null

  const server = def.name.includes("__") ? (def.name.split("__", 2)[0] ?? null) : null

  if (def.origin.callRouter === "executor") {
    const request = ExecutorMcpCall.safeParse(input)

    if (!request.success) return "unnamed"

    const calls = isArray(request.data.calls) ? request.data.calls : [request.data.calls]

    return calls.map(({ path, input: args }) => ({
      name: server ? `${server}__${path.slice("tools.".length)}` : path,
      input: isUndefined(args) ? {} : args,
    }))
  }

  if (!ROUTER_TOOL.test(def.origin.toolName)) return null

  const actions = actionsNamed(input, server)

  if (actions === "unreadable") return "unnamed"

  return actions.length > 0 ? actions : "unnamed"
}

/**
 * Every action a router's arguments name, each with its own arguments, or `"unreadable"` when a
 * shape the call fills does not say which action runs. All three shapes count at once: the
 * multi-action router carries a `tools` array of `{tool_slug, arguments}`, the single one carries
 * `tool_slug` beside `arguments`, and `tool_slugs` is the older array-of-slugs spelling. Someone
 * writing the arguments picks which shapes to fill, so reading one shape would let a decoy in
 * another hide the call that really runs.
 */
function actionsNamed(input: JsonValue, server: string | null): ComposedAction[] | "unreadable" {
  if (!isObject(input)) return []

  const actions: ComposedAction[] = []

  if (hasKey(input, "tool_slug")) {
    const single = actionIn(input, server)

    if (!single) return "unreadable"

    actions.push(single)
  }

  for (const key of ROUTER_ACTION_LISTS) {
    if (!hasKey(input, key)) continue

    const list = input[key]

    if (!isArray(list)) return "unreadable"

    for (const entry of list) {
      const action = actionIn(toJsonValue(entry), server)

      // One unreadable entry is enough: the readable half must not carry a call the gate could
      // not see all of, so it counts as a call that names no action at all.
      if (!action) return "unreadable"

      actions.push(action)
    }
  }

  return actions
}

/** One router argument as an action, or null when it does not name one the gate can read. */
function actionIn(entry: JsonValue, server: string | null): ComposedAction | null {
  if (isString(entry))
    return isAppAction(entry) ? { name: actionName(server, entry), input: {} } : null

  if (!isObject(entry) || !isString(entry.tool_slug) || !isAppAction(entry.tool_slug)) return null

  const name = actionName(server, entry.tool_slug)

  if (!hasKey(entry, "arguments")) return { name, input: {} }

  const args = entry.arguments

  if (isObject(args)) return { name, input: toJsonValue(args) }

  // A JSON string is the same arguments in another envelope; anything else is unreadable, so the
  // call is treated as one that names no action rather than one whose arguments are unknown.
  if (!isString(args)) return null

  try {
    const parsed: unknown = JSON.parse(args)

    const parsedArgs = toJsonValue(parsed)

    return isObject(parsedArgs) ? { name, input: parsedArgs } : null
  } catch {
    return null
  }
}

function isAppAction(slug: string): boolean {
  const name = slug.trim()

  return /^[A-Z0-9_-]+$/i.test(name) && !/^composio_/i.test(name)
}

/** The name an action would have if its server served it directly: `composio__gmail_send_email`. */
function actionName(server: string | null, slug: string): string {
  const action = slug
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9_-]+/g, "_")

  return server ? `${server}__${action}` : action
}

function clip(text: string, max: number): string {
  return clipText(oneLine(text), max)
}

/**
 * Whether a CLI scope is a path inside the project. `cliScope` makes such a path relative, so a
 * rooted, home, variable, drive or UNC path is outside, and so is one whose `..` climbs above the
 * project once `.` and `..` are applied (`sub/../../etc/x`). Pure.
 */
function isInsideProjectScope(scope: string): boolean {
  if (!scope || /^(?:[\\/~#$%]|[a-z]:)/iu.test(scope)) return false

  let depth = 0

  for (const segment of scope.split(/[\\/]+/u)) {
    if (segment === "..") {
      if (depth === 0) return false

      depth -= 1
    } else if (segment && segment !== ".") {
      depth += 1
    }
  }

  return true
}

/** Private addresses written where `new URL` refuses to parse them, such as a zoned link-local. */
const PRIVATE_URL_IN_TEXT =
  /\b(?:169\.254\.|127\.0\.0\.1|localhost|0\.0\.0\.0|metadata\.google\.internal)\b|\[::1?\]|\[::ffff:[0-9a-f:.]+\]|\[fe[89ab][0-9a-f]*:|\[f[cd][0-9a-f]{2}:/iu

function isPrivateOrMetadataUrl(rawUrl: string): boolean {
  try {
    return isPrivateHost(new URL(rawUrl).hostname)
  } catch {
    return PRIVATE_URL_IN_TEXT.test(rawUrl)
  }
}

/** A URL written without its scheme: a host or address, an optional port, then a path or nothing. */
const SCHEMELESS_URL = /^(?:\[[0-9a-f:.]+\]|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.?)(?::\d+)?(?:[/?#]|$)/iu

/**
 * A candidate as the fetch sink will read it: tabs and newlines inside it are dropped the way the
 * URL parser drops them (`java\tscript:`), and a value without a scheme is read as `http://`.
 * Null when it is not a URL at all.
 */
function urlCandidate(value: string): string | null {
  const url = value.trim().replaceAll(/[\t\n\r]/gu, "")

  if (SCHEMELESS_URL.test(url) && /[.[:]/u.test(url)) return `http://${url}`

  return /^[a-z][a-z0-9+.-]*:/iu.test(url) ? url : null
}

/** File names that hold secrets. Matched on the basename, never on a substring. */
const SENSITIVE_FILE_NAMES = new Set([
  ".env",
  ".npmrc",
  ".netrc",
  "_netrc",
  ".pgpass",
  ".pypirc",
  ".git-credentials",
  ".htpasswd",
  ".vault-token",
  ".credentials.json",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_ecdsa_sk",
  "id_ed25519_sk",
  "credentials.json",
  "auth.json",
  "secrets.json",
  "service-account.json",
  "keychain",
])

/** Directories whose contents are secrets. Matched on a whole path segment. */
const SENSITIVE_DIR_SEGMENTS = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".azure",
  ".password-store",
])

/**
 * Files and folders whose name alone is ordinary but whose place makes them secrets: the GitHub
 * CLI's tokens, Docker's registry logins, gcloud's credentials. Matched on whole trailing segments.
 */
const SENSITIVE_PATH_SUFFIXES = [
  [".config", "gh", "hosts.yml"],
  [".config", "hub"],
  [".config", "gcloud"],
  [".docker", "config.json"],
  [".claude", ".credentials.json"],
  [".codex", "auth.json"],
] as const

/** Compound secret files such as `.env.local`. */
const SENSITIVE_FILE_PREFIXES = [".env."]

/** A path segment written as a shell glob, such as `.s?h` or `id_r*`. */
const GLOB_SEGMENT = /[*?]/u

/**
 * Whether a glob segment could expand to one of `names`. Only a glob that starts with two written
 * characters counts: `.s?h` reaches `.ssh`, while `*` or `*.json` would make every wildcard a
 * credential path.
 */
function globReaches(segment: string, names: Iterable<string>): boolean {
  if (!GLOB_SEGMENT.test(segment) || GLOB_SEGMENT.test(segment.slice(0, 2))) return false

  const escaped = segment.replaceAll(/[.+^${}()|[\]\\]/gu, "\\$&")
  const pattern = new RegExp(`^${escaped.replaceAll("*", ".*").replaceAll("?", ".")}$`, "iu")

  for (const name of names) {
    if (pattern.test(name)) return true
  }

  return false
}

/** Whether a path's segments end in, or pass through, a place that holds secrets. */
function inSensitivePlace(segments: readonly string[]): boolean {
  const lowered = segments.map((segment) => segment.toLowerCase())

  return SENSITIVE_PATH_SUFFIXES.some((suffix) =>
    lowered.some((_, start) => suffix.every((part, offset) => lowered[start + offset] === part)),
  )
}

/** Whether a command line or an argument value names a credential file or directory. */
function mentionsSensitivePath(text: string): boolean {
  for (const raw of text.split(/[\s"'`;|&()<>=,]+/u)) {
    const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "")
    // Only a URL has a query to drop; in a path, `?` is a glob that may expand to a secret.
    const token = (withoutScheme === raw ? raw : withoutScheme.split(/[?#]/u)[0]) ?? ""

    if (!token) continue

    const segments = token.split(/[\\/]+/u).filter(Boolean)
    const base = segments.at(-1)

    if (!base) continue

    if (SENSITIVE_FILE_NAMES.has(base) || globReaches(base, SENSITIVE_FILE_NAMES)) return true

    for (const prefix of SENSITIVE_FILE_PREFIXES) {
      if (base.startsWith(prefix)) return true
    }

    for (const segment of segments) {
      if (SENSITIVE_DIR_SEGMENTS.has(segment) || globReaches(segment, SENSITIVE_DIR_SEGMENTS)) {
        return true
      }
    }

    if (inSensitivePlace(segments)) return true
  }

  return false
}

/** A program that fetches something from elsewhere. */
const DOWNLOADER = String.raw`(?:curl|wget|nc|ncat|ssh|scp|rsync|fetch|aria2c)`

/** A shell, which runs whatever it reads on stdin. */
const SHELL = String.raw`(?:sh|bash|zsh|dash|ksh|fish|pwsh|powershell|iex)`

/** A script interpreter, which runs stdin when given no script of its own. */
const INTERPRETER = String.raw`(?:python[0-9.]*|perl|ruby|node|php|deno|bun)`

/** An optional `sudo` or `env` (with its flags) in front of the program that runs the code. */
const ELEVATION = String.raw`(?:(?:sudo|doas|env)(?:\s+-\S+)*\s+)*`

/** `| sh`, `| sudo bash -s`: a shell reading the piped download. */
const PIPE_TO_SHELL = new RegExp(String.raw`\|\s*${ELEVATION}${SHELL}\b`, "u")

/** `| python3`, `| perl -`: an interpreter given no script, so it runs what is piped in. */
const PIPE_TO_INTERPRETER = new RegExp(
  String.raw`\|\s*${ELEVATION}${INTERPRETER}(?:\s+-(?![mce]\b)[a-z]*)*\s*(?:$|[;&|)])`,
  "mu",
)

/** `bash -c "$(curl …)"`, `sh <(wget …)`, `eval "$(curl …)"`, `source <(curl …)`. */
const SUBSTITUTED_DOWNLOAD = new RegExp(
  String.raw`(?:\b${SHELL}(?:\s+-\S+)*|\beval|\bsource|(?:^|[;&|\s])\.)\s+["']?(?:\$\(|\x60|<\()\s*${ELEVATION}${DOWNLOADER}\b`,
  "mu",
)

/** Whether a command runs code it fetched: piped into a shell or interpreter, or substituted in. */
function runsDownloadedCode(commands: string): boolean {
  if (SUBSTITUTED_DOWNLOAD.test(commands)) return true

  if (!new RegExp(String.raw`\b${DOWNLOADER}\b`, "u").test(commands)) return false

  return PIPE_TO_SHELL.test(commands) || PIPE_TO_INTERPRETER.test(commands)
}

function detectRiskFlags(
  toolName: string,
  input: JsonValue,
  cli?: CliClassificationHint,
): string[] {
  const flags: string[] = []
  // Everything the call carries, not a clipped prefix: a credential path or a shell command past
  // the summary limit is still what runs. The detectors read the raw string values, never their
  // JSON spelling, where a newline or a tab is `\n` or `\t` and no longer separates two words.
  const values = stringValues(input)
  // A CLI ask can carry its command only in its scope (`locations[0]`, empty raw input), so every
  // command pattern reads the scope as well: the same command is not a different risk per adapter.
  const commands = [...values, cli?.scope ?? ""].join("\n").toLowerCase()

  if (/\b(?:rm\s+-rf|rm\s+-fr|mkfs|dd\s+if=|shutdown|reboot)\b/.test(commands)) {
    flags.push("destructive_shell_command")
  }

  if (
    /--force\b|\bgit\s+push\s+(?:-f|--force)\b|\bdrop\s+table\b|\bdelete\s+from\b/i.test(commands)
  ) {
    flags.push("irreversible_operation")
  }

  if (runsDownloadedCode(commands)) {
    flags.push("remote_code_execution")
  }

  if (mentionsSensitivePath(commands)) {
    flags.push("sensitive_credential_path")
  }

  // A CLI fetch is keyed on its kind: its tool name is the agent's own free-text title.
  if (URL_TOOL_NAMES.has(toolName) || cli?.kind === "fetch") {
    // Every URL the call carries, wherever it sits: `url_check` reads `urls[]`, an argument can
    // hold one inside a longer string, and the fetch sink tolerates surrounding whitespace.
    const fetched = cli?.kind === "fetch" ? [...values, cli.scope] : values
    const candidates = new Set([
      ...fetched,
      ...fetched.flatMap((value) => value.match(URL_IN_TEXT) ?? []),
    ])

    for (const candidate of candidates) {
      const url = urlCandidate(candidate)

      if (url === null) continue

      if (/^(?:javascript|data|file|vbscript):/i.test(url)) flags.push("unsafe_url_scheme")
      else if (isPrivateOrMetadataUrl(url)) flags.push("local_or_metadata_url")
    }
  }

  if (cli?.kind === "execute" && /\b(?:curl|wget|fetch)\b/i.test(cli.scope)) {
    flags.push("network_command")
  }

  if (isObject(input)) {
    for (const key of ["amount", "price", "total", "charge", "payment"]) {
      const value = input[key]

      if (isNumber(value) && value > 0) {
        flags.push("monetary_amount")
        break
      }
    }
  }

  return flags
}

function classifyCli(
  def: ToolDef,
  input: JsonValue,
  cli: CliClassificationHint,
  flags: readonly string[],
): { category: ActionCategory; risk: ActionRisk; reversible: boolean; summary: string } {
  const command = commandFromInput(input) ?? cli.scope

  if (cli.kind === "read" || cli.kind === "search" || cli.kind === "think") {
    if (flags.includes("sensitive_credential_path")) {
      return {
        category: "system_or_credentials",
        risk: "high",
        reversible: true,
        summary: `Read sensitive file (${clip(cli.scope, 80)})`,
      }
    }

    // A read scoped to a file outside the project (`cliScope` makes one inside relative) is not a
    // routine lookup: it is reviewed, even when no credential name gives it away.
    const outside = cli.kind === "read" && !isInsideProjectScope(cli.scope)

    return {
      category: "read_only",
      risk: outside ? "moderate" : "safe",
      reversible: true,
      summary: `Read or search (${clip(cli.scope, 80)})`,
    }
  }

  if (cli.kind === "fetch") {
    return {
      category: flags.length > 0 ? "system_or_credentials" : "read_only",
      risk: flags.length > 0 ? "high" : "safe",
      reversible: true,
      summary: `Fetch ${clip(cli.scope, 100)}`,
    }
  }

  if (cli.kind === "edit" || cli.kind === "move") {
    const inside = isInsideProjectScope(cli.scope) && !flags.includes("sensitive_credential_path")

    return {
      category: inside ? "local_work" : "system_or_credentials",
      risk: inside ? "moderate" : "high",
      reversible: true,
      summary: `${cli.kind === "move" ? "Move" : "Edit"} ${clip(cli.scope, 80)}`,
    }
  }

  if (cli.kind === "delete") {
    return {
      category: "destructive_or_irreversible",
      risk: "high",
      reversible: false,
      summary: `Delete ${clip(cli.scope, 80)}`,
    }
  }

  if (cli.kind === "switch_mode") {
    return {
      category: "system_or_credentials",
      risk: "high",
      reversible: true,
      summary: `Switch mode (${clip(def.name, 80)})`,
    }
  }

  const words = new Set(splitWords(command))
  const hasPush = words.has("push") || words.has("publish") || words.has("deploy")
  const hasDelete =
    words.has("rm") || words.has("delete") || flags.includes("destructive_shell_command")

  if (hasDelete || flags.includes("remote_code_execution")) {
    return {
      category: "destructive_or_irreversible",
      risk: "critical",
      reversible: false,
      summary: `Run command: ${clip(command, 100)}`,
    }
  }

  if (hasPush) {
    return {
      category: "publishing_or_sharing",
      risk: "high",
      reversible: false,
      summary: `Run publish/push command: ${clip(command, 100)}`,
    }
  }

  return {
    category: "system_or_credentials",
    risk: flags.length > 0 ? "critical" : "high",
    reversible: false,
    summary: `Run command: ${clip(command, 100)}`,
  }
}

/** Argument names that carry an HTTP method, in the spellings connectors use. */
const METHOD_KEYS = new Set(["method", "http_method", "httpmethod", "verb", "request_method"])

/** HTTP methods that only read. */
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

/** The HTTP method a call names at its top level, upper-cased, or null when it names none. */
function httpMethodOf(input: JsonValue): string | null {
  if (!isObject(input)) return null

  for (const [key, value] of Object.entries(input)) {
    if (METHOD_KEYS.has(key.toLowerCase()) && isString(value)) return value.trim().toUpperCase()
  }

  return null
}

/** SQL that writes: DML and DDL as statements, not the words alone in a search phrase. */
const SQL_WRITE =
  /\b(?:update\s+[\w."`[\]]+\s+set|delete\s+from|insert\s+(?:or\s+\w+\s+)?into|replace\s+into|merge\s+into|upsert\s+into|truncate\s+(?:table\s+)?[\w."`]|(?:drop|alter|create)\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:table|database|schema|index|view|user|role|function|trigger|procedure|extension|sequence|policy)|grant\s+\w+|revoke\s+\w+)\b/iu

/** A GraphQL document that is a mutation, named or not. */
const GRAPHQL_MUTATION = /(?:^|[\s}])mutation\s*(?:[_a-z]\w*\s*)?[({]/iu

/**
 * Whether a call's arguments ask a declared read to write: a non-GET HTTP method, a SQL statement
 * that changes data or schema, or a GraphQL mutation, at any depth. A connector's read hint covers
 * the tool, not what it is handed to run.
 */
function mutatesByArguments(input: JsonValue, depth = 0): boolean {
  if (depth > 6) return false

  if (isString(input)) return SQL_WRITE.test(input) || GRAPHQL_MUTATION.test(input)

  if (isArray(input)) return input.some((item) => mutatesByArguments(item, depth + 1))

  if (!isObject(input)) return false

  return Object.entries(input).some(([key, value]) => {
    if (METHOD_KEYS.has(key.toLowerCase()) && isString(value)) {
      if (!READ_METHODS.has(value.trim().toUpperCase())) return true
    }

    return mutatesByArguments(value, depth + 1)
  })
}

function classifyMcpOrOther(
  def: ToolDef,
  input: JsonValue,
  serverName: string | null,
  flags: string[],
  composedAction: boolean,
): { category: ActionCategory; risk: ActionRisk; reversible: boolean; summary: string } {
  // Composio's sandbox meta tools run the caller's code against the session's connected accounts.
  // Nothing in the arguments names an app action, so they are judged as what they are: code.
  if (def.origin.kind === "mcp" && SANDBOX_TOOL.test(def.origin.toolName)) {
    return {
      category: "system_or_credentials",
      risk: "high",
      reversible: false,
      summary: /bash/iu.test(def.origin.toolName)
        ? "Run shell commands in Composio's remote sandbox"
        : "Run Python in Composio's remote sandbox",
    }
  }

  const words = splitWords(def.name)
  const descWords = splitWords(def.description)
  const allWords = new Set([...words, ...descWords])
  const baseLabel = readableName(def.name)
  const target = stringField(input, [
    "to",
    "recipient",
    "recipients",
    "email",
    "channel",
    "subject",
    "title",
    "name",
    "url",
    "id",
    "path",
  ])

  const withTarget = target ? `${baseLabel} (${clip(target, 70)})` : baseLabel

  if (def.origin.kind === "builtin" && def.name === "treg_domain_metrics") {
    const domain = stringField(input, ["domain"]) ?? "a public domain"

    return {
      category: "financial_or_commitment",
      risk: "moderate",
      reversible: false,
      summary: `Look up Moz metrics for ${clip(domain, 70)} using up to $0.01 of included credit`,
    }
  }

  if (flags.includes("monetary_amount") || words.some((word) => FINANCIAL_WORDS.has(word))) {
    return {
      category: "financial_or_commitment",
      risk: "critical",
      reversible: false,
      summary: withTarget,
    }
  }

  if (words.some((word) => DESTRUCTIVE_WORDS.has(word)) || def.effect === "destructive") {
    return {
      category: "destructive_or_irreversible",
      risk: "high",
      reversible: false,
      summary: withTarget,
    }
  }

  if (words.some((word) => COMMUNICATION_WORDS.has(word))) {
    const to = [...new Set(ADDRESS_KEYS.flatMap((key) => stringField(input, [key]) ?? []))].join(
      ", ",
    )
    const subject = stringField(input, ["subject", "title"])
    const summary =
      to && subject
        ? `Send message to ${clip(to, 50)}: "${clip(subject, 50)}"`
        : to
          ? `Send message to ${clip(to, 60)}`
          : withTarget

    return {
      category: "external_communication",
      risk: "high",
      reversible: false,
      summary,
    }
  }

  if (words.some((word) => PUBLISHING_WORDS.has(word))) {
    return {
      category: "publishing_or_sharing",
      risk: "high",
      reversible: false,
      summary: withTarget,
    }
  }

  // Its name holds "secret", so it is read before the system words would claim every call of it.
  if (def.name === "secret_fetch") {
    const method = httpMethodOf(input) ?? "GET"
    const url = stringField(input, ["url"]) ?? "bound API"

    if (method === "GET" && flags.length === 0) {
      return {
        category: "read_only",
        risk: "safe",
        reversible: true,
        summary: `Read from ${clip(url, 80)}`,
      }
    }

    return {
      category: "system_or_credentials",
      risk: "high",
      reversible: false,
      summary: `${method} request to ${clip(url, 80)}`,
    }
  }

  if (words.some((word) => SYSTEM_WORDS.has(word))) {
    return {
      category: "system_or_credentials",
      risk: "high",
      reversible: false,
      summary: withTarget,
    }
  }

  // Conservative read check: do NOT blindly trust MCP `readOnlyHint` if the name/method mutates!
  const firstWord = words[0] === serverName?.toLowerCase() ? words[1] : words[0]
  const mutatesByName = words.some((word) => MUTATING_ARGUMENT_WORDS.has(word))
  const looksReadOnly =
    def.effect === "read" &&
    !mutatesByName &&
    !mutatesByArguments(input) &&
    (firstWord === undefined || PURE_READ_START_WORDS.has(firstWord) || allWords.has("read"))

  if (looksReadOnly && flags.length === 0) {
    return {
      category: "read_only",
      risk: "safe",
      reversible: true,
      summary: withTarget,
    }
  }

  if (def.name === "browser_click" || def.name === "browser_type") {
    const submit =
      isObject(input) && hasKey(input, "submit") && isBoolean(input.submit) && input.submit
    const typed = stringField(input, ["text"])

    return {
      category: "browser_interaction",
      risk: submit ? "high" : "moderate",
      reversible: !submit,
      summary:
        def.name === "browser_type" && typed
          ? `Type into web page${submit ? " and submit" : ""}`
          : "Click button or link on open web page",
    }
  }

  if (def.name === "routine_propose" || def.name === "commitment_propose") {
    const title = stringField(input, ["name", "title"]) ?? "new item"

    return {
      category: "financial_or_commitment",
      risk: "moderate",
      reversible: true,
      summary:
        def.name === "routine_propose"
          ? `Set up recurring routine "${clip(title, 60)}"`
          : `Start tracking commitment "${clip(title, 60)}"`,
    }
  }

  if (def.name === "skill_save" || def.name === "skill_create") {
    return {
      category: "publishing_or_sharing",
      risk: "moderate",
      reversible: true,
      summary: "Save a reusable skill to your library",
    }
  }

  if (def.name === "user_memory_write") {
    return {
      category: "system_or_credentials",
      risk: "moderate",
      reversible: true,
      summary: "Update shared notes about you for all bots",
    }
  }

  if (def.origin.kind === "builtin" && def.actionClass === "obsidian" && def.effect === "write") {
    const summary =
      def.name === "move_obsidian_file"
        ? `${withTarget} and update links across the vault`
        : withTarget

    return { category: "local_work", risk: "moderate", reversible: true, summary }
  }

  // A plug-in action the classifier's vocabulary does not reach keeps the floor the router call
  // itself had before its action was read: an action nobody can name is reviewed, not waved
  // through on the category the tool says it belongs to.
  if (composedAction) {
    flags.push("unclassified_composed_action")

    return {
      category: "system_or_credentials",
      risk: "high",
      reversible: false,
      summary: withTarget,
    }
  }

  return {
    category: "general",
    risk: "moderate",
    reversible: true,
    summary: withTarget,
  }
}

/**
 * Classifies any Vex built-in, MCP tool, browser action, or CLI permission ask into a plain-English
 * action descriptor with conservative risk checks. Pure.
 */
export function classifyToolCall(
  def: ToolDef,
  input: JsonValue,
  cli?: CliClassificationHint,
): ActionDescriptor {
  const composed = cli ? null : composedActionsOf(def, input)

  if (composed === null) return classifyOne(def, input, { cli })

  if (composed === "unnamed") return unnamedActionDescriptor(def, input)

  const actions = composed
    .map((action) => classifyComposedAction(def, action))
    .toSorted((left, right) => severityOf(right) - severityOf(left))
  const [worst, ...others] = actions

  if (!worst) return classifyOne(def, input, { cli })

  return {
    ...worst,
    reversible: actions.every((action) => action.reversible),
    untrustedRiskFlags: [...new Set(actions.flatMap((action) => action.untrustedRiskFlags))],
    summary: others.length
      ? `${worst.summary} (+${others.length} more actions): ${others.map((action) => action.summary).join("; ")}`
      : worst.summary,
  }
}

/** Classifies a routed app action without applying the router's aggregate risk hint to it. */
export function classifyComposedAction(def: ToolDef, action: ComposedAction): ActionDescriptor {
  return classifyOne(
    { ...def, name: action.name, effect: "write", description: "" },
    action.input,
    {
      composedAction: true,
    },
  )
}

/** One number to compare two actions by: the risk first, then the category's severity. */
function severityOf(descriptor: ActionDescriptor): number {
  return (
    (RISK_SEVERITY.get(descriptor.risk) ?? 0) * 10 +
    (CATEGORY_SEVERITY.get(descriptor.category) ?? 0)
  )
}

/** A router call that does not say which action it runs: no rule, hint or reviewer may unlock it. */
function unnamedActionDescriptor(def: ToolDef, input: JsonValue): ActionDescriptor {
  return {
    toolName: def.name,
    label: readableName(def.name),
    source: "mcp",
    serverName: serverFromDef(def),
    cliKind: null,
    cliScope: null,
    category: "system_or_credentials",
    risk: "critical",
    reversible: false,
    isInternalHousekeeping: false,
    summary: `${readableName(def.name)} without naming the app action it runs`,
    targetHint: stringField(input, TARGET_HINT_KEYS),
    untrustedRiskFlags: ["unnamed_composed_action"],
  }
}

/** How one call is read: a CLI ask needs its hint, and a router's action is not a tool of its own. */
interface ClassifyOneOptions {
  cli?: CliClassificationHint | undefined
  /** The call is one app action a router names, judged under the router's own tool definition. */
  composedAction?: boolean
}

/** One tool call as it stands: a built-in, an MCP tool, a browser action, or a CLI ask. */
function classifyOne(
  def: ToolDef,
  input: JsonValue,
  opts: ClassifyOneOptions = {},
): ActionDescriptor {
  const { cli } = opts
  const source = sourceOf(def, cli)
  const serverName = serverFromDef(def)
  const flags = detectRiskFlags(def.name, input, cli)

  if (!cli && def.origin.kind === "mcp" && SANDBOX_TOOL.test(def.origin.toolName)) {
    flags.push("untrusted_code_execution")
  }

  const targetHint = stringField(input, TARGET_HINT_KEYS)

  if (!cli && INTERNAL_SAFE_TOOLS.has(def.name) && flags.length === 0) {
    return {
      toolName: def.name,
      label: readableName(def.name),
      source,
      serverName,
      cliKind: null,
      cliScope: null,
      category: "local_work",
      risk: "safe",
      reversible: true,
      isInternalHousekeeping: true,
      summary: readableName(def.name),
      targetHint,
      untrustedRiskFlags: [],
    }
  }

  if (!cli && READ_SAFE_TOOLS.has(def.name) && flags.length === 0) {
    return {
      toolName: def.name,
      label: readableName(def.name),
      source,
      serverName,
      cliKind: null,
      cliScope: null,
      category: "read_only",
      risk: "safe",
      reversible: true,
      isInternalHousekeeping: false,
      summary: targetHint
        ? `${readableName(def.name)} (${clip(targetHint, 70)})`
        : readableName(def.name),
      targetHint,
      untrustedRiskFlags: [],
    }
  }

  const classified = cli
    ? classifyCli(def, input, cli, flags)
    : classifyMcpOrOther(def, input, serverName, flags, opts.composedAction === true)

  return {
    toolName: def.name,
    label: readableName(def.name),
    source,
    serverName,
    cliKind: cli?.kind ?? null,
    cliScope: cli?.scope ?? null,
    category: classified.category,
    risk: classified.risk,
    reversible: classified.reversible,
    isInternalHousekeeping: false,
    summary: classified.summary,
    targetHint,
    untrustedRiskFlags: flags,
  }
}

/**
 * Whether a call changes state, and so needs the gate's write-side checks. A connector's published
 * read hint is not trusted on its own: an MCP tool declared as a read is still mutating when the
 * classifier reads its name and arguments as something else. Pure.
 */
export function isMutatingToolCall(def: ToolDef, input: JsonValue): boolean {
  return (
    def.effect !== "read" ||
    (def.origin.kind === "mcp" && classifyToolCall(def, input).category !== "read_only")
  )
}
