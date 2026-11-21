import type { ActionCategory, PermissionEffect } from "@vex/core/protocol/permissions"
import { isArray, isNull, isObject, isString } from "@vex/core/utils/guards"

/**
 * The standing-rule compiler and matcher: plain-English words compiled into targets at save time,
 * and the deterministic check of whether a saved rule covers one call. Pure.
 */

/** Infers a plain-language action category from a standing permission sentence. */
export function inferActionCategory(text: string): ActionCategory {
  const lower = text.toLowerCase()

  if (
    /\b(buy|buying|purchase|purchasing|pay|paying|payment|order|ordering|spend|spending|charge|charging|checkout|subscribe|money|funds|transfer|invoice)\b/.test(
      lower,
    )
  ) {
    return "financial_or_commitment"
  }

  if (
    /\b(delete|deleting|removal|remove|removing|trash|erase|erasing|purge|purging|wipe|wiping|drop|dropping)\b/.test(
      lower,
    )
  ) {
    return "destructive_or_irreversible"
  }

  if (
    /\b(email|emailing|mail|slack|whatsapp|telegram|imessage|message|messaging|reply|send|sending|dm)\b/.test(
      lower,
    )
  ) {
    return "external_communication"
  }

  if (/\b(publish|deploy|post|tweet|share|release|upload)\b/.test(lower)) {
    return "publishing_or_sharing"
  }

  if (/\b(file|folder|edit|write|create|note|document)\b/.test(lower)) {
    return "local_work"
  }

  if (/\b(browser|website|site|login|form)\b/.test(lower)) {
    return "browser_interaction"
  }

  if (/\b(command|terminal|shell|password|token|secret)\b/.test(lower)) {
    return "system_or_credentials"
  }

  return "general"
}

/** Glob (`*` any run, `?` one character) to a case-insensitive regular expression. Pure. */
export function globToRegExp(glob: string): RegExp {
  const escaped = glob.replaceAll(/[.+^${}()|[\]\\]/gu, "\\$&")

  return new RegExp(`^${escaped.replaceAll("*", ".*").replaceAll("?", ".")}$`, "iu")
}

/**
 * The fields a rule may be about, per kind of action. A rule naming a recipient or a repo is
 * matched against the recipient or the repo, never against any string that happens to appear in
 * the call: a body that mentions alice is not a call to alice.
 */
const PATH_FIELDS = [
  "path",
  "paths",
  "file",
  "files",
  "file_path",
  "filePath",
  "source_path",
  "destination_path",
  // Where a copy or move lands is a location the call reaches as much as where it starts.
  "destination",
  "destinations",
  "destination_folder",
  "dest",
  "target_path",
  "new_path",
  "old_path",
  "to_path",
  "from_path",
] as const

const TARGET_FIELDS: Partial<Record<ActionCategory, readonly string[]>> = {
  external_communication: [
    "to",
    "cc",
    "bcc",
    "recipient",
    "recipients",
    "email",
    "emails",
    "channel",
    // Composio's toolkits spell the same destination their own way: Gmail sends to
    // `recipient_email` (with `extra_recipients` for the rest of a To line), Telegram to `chat_id`.
    "recipient_email",
    "extra_recipients",
    "chat_id",
  ],
  publishing_or_sharing: ["url", "urls", "channel", "repo", "repository", ...PATH_FIELDS],
  local_work: [...PATH_FIELDS, "repo", "repository", "url", "urls"],
  financial_or_commitment: ["to", "recipient", "recipients", "url", "account", "payee"],
  destructive_or_irreversible: [...PATH_FIELDS, "repo", "repository", "command"],
  browser_interaction: ["url", "urls", "origin", "site"],
  system_or_credentials: [...PATH_FIELDS, "key", "name", "url", "urls"],
  read_only: [...PATH_FIELDS, "repo", "repository", "url", "urls", "query"],
}

const ALL_TARGET_FIELDS = [...new Set(Object.values(TARGET_FIELDS).flat())]

const RAW_MESSAGE_FIELDS = ["raw", "raw_message", "rawmessage", "mime"] as const
const EXTRA_RECIPIENT_FIELDS = [
  "channel_id",
  "channelid",
  "chat_id",
  "chatid",
  "destination",
  "destinations",
] as const

interface Recipients {
  addresses: string[]
  complete: boolean
}

const MAILBOX = /^[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[a-z]{2,}$/iu
const DISPLAY_NAME = /(?:"(?:[^"\\]|\\.)*"|[^,;<>\r\n@"]*)<([^<>]+)>/gu

function addAddresses(value: string, recipients: Recipients) {
  const plain = value.replace(DISPLAY_NAME, (_name, address: string) => {
    const mailbox = address.trim()

    if (!MAILBOX.test(mailbox)) return mailbox

    recipients.addresses.push(mailbox)

    return " "
  })

  for (const mailbox of plain.split(/[\s,;]+/u).filter(Boolean)) {
    if (MAILBOX.test(mailbox)) recipients.addresses.push(mailbox)
    else recipients.complete = false
  }
}

function readRecipientHeaders(value: string, recipients: Recipients) {
  const headers = (value.split(/\r?\n\r?\n/u, 1)[0] ?? "").replaceAll(/\r?\n[ \t]+/gu, " ")
  const addresses = headers.matchAll(/^(?:to|cc|bcc|resent-to|resent-cc|resent-bcc):([^\r\n]+)/gimu)
  const previousCount = recipients.addresses.length

  for (const match of addresses) addAddresses(match[1] ?? "", recipients)

  if (recipients.addresses.length === previousCount) recipients.complete = false
}

/** Field names compared without case, so `Bcc` and `filePath` read like `bcc` and `filepath`. */
function lowerFields(fields: readonly string[]): ReadonlySet<string> {
  return new Set(fields.map((field) => field.toLowerCase()))
}

/** The deepest a matcher reads into an input, so a cyclic or hostile shape cannot run away. */
const MAX_DEPTH = 6

/**
 * Calls `visit` with the value under every key in `fields` (compared without case), at any depth:
 * `{options: {bcc}}` names a recipient as much as `{bcc}` does.
 */
function forEachField(
  input: unknown,
  fields: ReadonlySet<string>,
  visit: (value: unknown) => void,
  depth = 0,
) {
  if (depth > MAX_DEPTH) return

  if (isArray(input)) {
    for (const entry of input) forEachField(entry, fields, visit, depth + 1)

    return
  }

  if (!isObject(input)) return

  for (const [key, value] of Object.entries(input)) {
    if (fields.has(key.toLowerCase())) visit(value)

    forEachField(value, fields, visit, depth + 1)
  }
}

/** The fields a category's rule reads, or every field any rule reads when the category is unknown. */
function targetFields(category: ActionCategory | null): readonly string[] {
  if (category === null) return ALL_TARGET_FIELDS

  return TARGET_FIELDS[category] ?? ALL_TARGET_FIELDS
}

function readRecipients(
  category: ActionCategory | null,
  input: unknown,
  mode: PermissionEffect,
): Recipients {
  const recipients: Recipients = { addresses: [], complete: isObject(input) }

  if (!isObject(input)) return recipients

  const fields = lowerFields([...targetFields(category), ...EXTRA_RECIPIENT_FIELDS])

  forEachField(input, fields, (value) => {
    if (value === undefined || isNull(value)) return

    for (const entry of isArray(value) ? value : [value]) {
      if (isString(entry)) addAddresses(entry, recipients)
      else recipients.complete = false
    }
  })

  forEachField(input, lowerFields(RAW_MESSAGE_FIELDS), (raw) => {
    if (raw === undefined || isNull(raw)) return

    if (mode === "deny" && isString(raw)) readRecipientHeaders(raw, recipients)
    else recipients.complete = false
  })

  return recipients
}

/**
 * Every address a string value of the call is made of, wherever it sits: a field the matcher has
 * no name for (`cc_emails`, `reply_to`) still sends to whoever it holds. Prose that merely mentions
 * an address is not an address list, so a body is left alone.
 */
function addressValues(input: unknown): string[] {
  return stringTargets(input).flatMap((value) => {
    const found: Recipients = { addresses: [], complete: true }

    addAddresses(value, found)

    return found.complete ? found.addresses : []
  })
}

function locationTargets(category: ActionCategory | null, input: unknown): string[] {
  const targets: string[] = []

  forEachField(input, lowerFields(targetFields(category)), (value) => {
    targets.push(...stringTargets(value))
  })

  return targets
}

/** A whole value that reads as a place: a home, rooted, relative, drive or UNC path, or a URL. */
const LOCATION_LIKE =
  /^(?:(?:~|\$home)(?:[\\/]|$)|\.{1,2}[\\/]|[\\/]|[a-z]:[\\/]|[a-z][a-z0-9+.-]*:\/\/)/iu

/** Every string value of the call that reads as a path or a URL, whatever field it sits in. */
function locationValues(input: unknown): string[] {
  return stringTargets(input).filter((value) => LOCATION_LIKE.test(value.trim()))
}

/** Keep paths with spaces whole and read command arguments as additional possible locations. */
function denyLocations(targets: readonly string[]): string[] {
  return targets.flatMap((value) => [value, ...value.split(/[\s,;]+/u).filter(Boolean)])
}

/** The segments of a path or URL, with a home prefix dropped so both spellings of home agree. */
function targetSegments(value: string): string[] {
  const segments = value
    .toLowerCase()
    .split(/[\\/]+/u)
    .filter(Boolean)

  return segments[0] === "~" || segments[0] === "$home" ? segments.slice(1) : segments
}

/** A glob's whole segments lined up at `start` of the value's, so a partial segment never matches. */
function alignsAt(glob: readonly string[], value: readonly string[], start: number): boolean {
  if (start + glob.length > value.length) return false

  return glob.every((segment, offset) => segment === value[start + offset])
}

/** Where a path is read from: the home folder, the filesystem root, or the folder the call runs in. */
type PathRoot = "home" | "absolute" | "relative"

/** A path as the matcher reads it: the root it starts from, and its segments with `.` and `..` gone. */
interface NamedPath {
  root: PathRoot
  segments: string[]
  /** Whether `..` stepped above the root, so the path does not say where it lands. */
  steppedOut: boolean
}

const ABSOLUTE_PATH = /^(?:[\\/]|[a-z]:[\\/])/iu
const WINDOWS_PATH = /^(?:[a-z]:[\\/]|\\\\)/iu

/** Segments with `.` dropped and `..` applied, and whether `..` stepped above the root. */
function resolveSegments(parts: readonly string[]): { segments: string[]; steppedOut: boolean } {
  const segments: string[] = []
  let steppedOut = false

  for (const part of parts) {
    if (part === ".") continue

    if (part === "..") {
      if (segments.length === 0) steppedOut = true
      else segments.pop()

      continue
    }

    segments.push(part)
  }

  return { segments, steppedOut }
}

/** A home prefix followed by either separator: `~\\x` is the same folder as `~/x` on Windows. */
const HOME_PATH = /^(?:~|\$home)(?=[\\/])/iu

function namedPath(value: string): NamedPath {
  const marked = HOME_PATH.test(value)
  const path = marked ? value.replace(HOME_PATH, "") : value
  const separators = marked || WINDOWS_PATH.test(path) ? /[\\/]+/u : /\/+/u
  const parts = path.split(separators).filter(Boolean)
  const resolved = resolveSegments(parts)

  if (marked) return { root: "home", ...resolved }

  return { root: ABSOLUTE_PATH.test(value) ? "absolute" : "relative", ...resolved }
}

/**
 * One URL segment as a browser reads it. An escape a URL may not carry is left as written, so a
 * malformed address still matches itself.
 */
function decodedSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function parseTargetUrl(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

/** Match URLs using the origin and pathname that the browser resolves. */
function urlCovers(glob: string, value: string, mode: PermissionEffect): boolean {
  const named = parseTargetUrl(glob)
  const actual = parseTargetUrl(value)

  if (!named || !actual || named.origin !== actual.origin) return false

  if (named.username !== actual.username || named.password !== actual.password) return false

  if (named.search && named.search !== actual.search) return false

  if (named.hash && named.hash !== actual.hash) return false

  if (named.pathname === "/") return true

  const namedSegments = named.pathname.replace(/\/$/u, "").slice(1).split("/").map(decodedSegment)
  // A server may decode `%2f` and `%2e` before it resolves the path, so `/drops/..%2fadmin` is read
  // as `/admin`: the escapes are decoded whole, and `.` and `..` applied, before lining up.
  const decoded = resolveSegments(
    decodedSegment(actual.pathname)
      .split(/[\\/]+/u)
      .filter(Boolean),
  )

  if (mode === "allow") {
    return !decoded.steppedOut && alignsAt(namedSegments, decoded.segments, 0)
  }

  const written = actual.pathname.slice(1).split("/").map(decodedSegment)
  const wall = namedSegments.map(lowerSegment)

  return [written, decoded.segments].some((segments) =>
    alignsAt(wall, segments.map(lowerSegment), 0),
  )
}

function lowerSegment(segment: string): string {
  return segment.toLowerCase()
}

/** An allow covers only a path in the same explicit root, with no unresolved parent segments. */
function pathCovers(glob: string, value: string): boolean {
  const named = namedPath(glob)
  const actual = namedPath(value)

  if (named.steppedOut || actual.steppedOut || named.root !== actual.root) return false

  return alignsAt(named.segments, actual.segments, 0)
}

/**
 * Whether a rule that names a path or a URL also names this value. An allow needs the value inside
 * the named root, so it is resolved and lined up from the start. A deny may line up anywhere in the
 * path: a wall that is slightly too wide is the safe direction, and taking permission away is the
 * only thing it can do. Both sides are resolved first, so a wall written with `..` names the same
 * folder the allow direction would.
 */
function locationMatches(glob: string, value: string, mode: "allow" | "deny"): boolean {
  if (!glob.includes("/")) return false

  const globIsUrl = glob.includes("://")

  // A path never answers for an address, and a URL never answers for a file on disk.
  if (globIsUrl !== value.includes("://")) return false

  if (globIsUrl) return urlCovers(glob, value, mode)

  if (mode === "allow") return pathCovers(glob, value)

  const walls = wallReadings(glob)
  const paths = wallReadings(value)

  return walls.some((wall) => paths.some((path) => linesUpAnywhere(wall, path)))
}

/**
 * The readings of a path a wall may line up against: the segments as written, and with `.` and `..`
 * applied. A wall written with `..` needs the second to name anything real, and the first keeps a
 * wall that is only slightly too wide, which is the safe direction. A wall with no root of its own
 * also reads from each later head, because the folder the call runs in is not known here: a Never
 * about `src/components/Button.tsx` blocks `components/Button.tsx` at any root. Its last segment
 * alone is left out, so a rule about a path never turns into a rule about a file name.
 */
function wallReadings(value: string): string[][] {
  const written = targetSegments(value)
  const resolved = resolveSegments(written).segments
  const whole = resolved.join("/") === written.join("/") ? [written] : [written, resolved]

  if (namedPath(value).root !== "relative") return whole

  return whole.flatMap((segments) =>
    segments.flatMap((_, head) => {
      if (head === 0) return [segments]

      if (segments.length - head < 2) return []

      return [segments.slice(head)]
    }),
  )
}

/** Whether a wall's segments appear anywhere in a path's, so a folder at another root still counts. */
function linesUpAnywhere(wall: readonly string[], path: readonly string[]): boolean {
  for (let start = 0; start <= path.length - wall.length; start += 1) {
    if (alignsAt(wall, path, start)) return true
  }

  return false
}

/** Whether a rule naming a file name covers a path that ends in it, at any root. */
function basenameMatches(glob: string, value: string, mode: PermissionEffect): boolean {
  if (!glob.includes(".") || glob.includes("/") || glob.includes("@")) return false

  if (!value.includes("/") || value.includes("://") || value.includes("@")) return false

  const basename = namedPath(value).segments.at(-1)

  return mode === "allow" ? basename === glob : basename?.toLowerCase() === glob.toLowerCase()
}

/** A rule target that is a bare domain, such as `example.com`. */
const BARE_DOMAIN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/iu

/**
 * Whether a rule naming a bare domain names the host of this URL. A Never also covers the domain's
 * subdomains, as it does for addresses; an allow keeps to the host the words name.
 */
function domainMatches(glob: string, value: string, mode: PermissionEffect): boolean {
  if (!BARE_DOMAIN.test(glob) || !value.includes("://")) return false

  const host = parseTargetUrl(value.trim())?.hostname.toLowerCase().replace(/\.+$/u, "")
  const domain = glob.toLowerCase()

  if (!host) return false

  return host === domain || (mode === "deny" && host.endsWith(`.${domain}`))
}

function targetMatches(glob: string, value: string, mode: PermissionEffect): boolean {
  if (glob.includes("/")) return locationMatches(glob, value, mode)

  if (value.includes("/")) {
    return domainMatches(glob, value, mode) || basenameMatches(glob, value, mode)
  }

  return mode === "allow" ? glob === value : glob.toLowerCase() === value.toLowerCase()
}

function addressMatches(glob: string, value: string, mode: PermissionEffect): boolean {
  const address = value.toLowerCase()
  const pattern = glob.toLowerCase()
  const domain = address.split("@").at(-1) ?? ""

  if (pattern.includes("@")) return address === pattern

  return domain === pattern || (mode === "deny" && domain.endsWith(`.${pattern}`))
}

function stringTargets(value: unknown, depth = 0): string[] {
  if (depth > MAX_DEPTH || isNull(value)) return []

  if (isString(value)) return [value]

  if (isArray(value)) return value.flatMap((entry) => stringTargets(entry, depth + 1))

  if (isObject(value)) {
    return Object.values(value).flatMap((entry) => stringTargets(entry, depth + 1))
  }

  return []
}

/**
 * Structured rule compiled from plain English at write time, so a Never rule can match without
 * any model call. `category` and at least one pattern decide whether it may match deterministically.
 */
export interface CompiledStandingRule {
  category: ActionCategory
  toolPattern: string | null
  /**
   * Every target the words name, of the one kind they name. All of them are compiled: a rule that
   * names three addresses guards all three, rather than the first one and nothing else.
   */
  targetGlobs: readonly string[]
  /**
   * Whether the words also name a target of another kind — an address beside a path — which one
   * rule cannot mean. Such a rule is refused rather than saved guarding half of what was typed.
   */
  mixedTargetKinds: boolean
  /**
   * Whether the words name a bare file beside a folder as a second location — "~/repo and
   * package.json" — which one allow cannot cover without widening it to that file name at every
   * root: it is refused at save rather than dropped without a word. A file the words put inside the
   * folder needs no entry of its own, so it never sets this.
   */
  droppedFileNames: boolean
  /**
   * Whether a target is longer than a stored rule may carry, which would make the whole list of
   * rules unreadable. Such a rule is refused at save.
   */
  tooLongTarget: boolean
}

const EMAIL_IN_TEXT = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu
const URL_IN_TEXT = /https?:\/\/[^\s"'`<>]+/giu
const QUOTED_TARGET = /(?<!\w)(["'`])([^\r\n]+?)\1/gu
const PATH_IN_TEXT =
  /(?<![\w/.~$])(?:(?:~|\$home)(?:\/[\w.-]+)+|(?:\.{1,2}\/|(?:[a-z]:)?\/)[\w.-]+(?:\/[\w.-]+)*|[\w.-]+(?:\/[\w.-]+){2,}|[\w.-]+\/[\w.-]*\.[a-z0-9]+)/giu
const DOMAIN_IN_TEXT = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/giu
const HOME_PREFIX = /^(?:~|\$home)(?=\/)/iu
const TRAILING_PUNCTUATION = /[.,;:!?]+$/u

/** A bare file name such as `package.json`, which is a path even though it reads like a domain. */
const FILE_NAME = /^[\w-]+\.[\w-]+$/u

/** The longest target a stored rule may carry, whatever length of sentence produced it. */
const MAX_TARGET_LENGTH = 200

interface NamedTarget {
  text: string
  at: number
  quoted?: true
}

function namedOf(text: string, pattern: RegExp): NamedTarget[] {
  return [...text.matchAll(pattern)].map((match) => ({ text: match[0], at: match.index }))
}

/** A quoted path can contain spaces and punctuation. Match it before unquoted paths. */
function quotedTargets(text: string): NamedTarget[] {
  return [...text.matchAll(QUOTED_TARGET)].flatMap((match) => {
    const target = match[2]

    if (!target?.includes("/")) return []

    return [{ text: target, at: match.index + 1, quoted: true }]
  })
}

function outside(targets: readonly NamedTarget[], spans: readonly NamedTarget[]): NamedTarget[] {
  return targets.filter((target) => !spans.some((span) => inside(target, span)))
}

/** Whether one match sits inside another, so it names the same thing more narrowly. */
function inside(target: NamedTarget, span: NamedTarget): boolean {
  return target.at >= span.at && target.at + target.text.length <= span.at + span.text.length
}

/** The words between two matches, in the order they were written. */
function between(left: NamedTarget, right: NamedTarget, text: string): string {
  const [first, second] = left.at <= right.at ? [left, right] : [right, left]

  return text.slice(first.at + first.text.length, second.at)
}

/** Words that name a second location beside the first, rather than a place inside it. */
const SECOND_LOCATION = /\b(?:and|or|plus)\b|,/u
/** A possessive that puts the file inside the folder before it: "and its package.json". */
const POSSESSED_FILE = /\b(?:and|plus)\s+(?:its|their)\b/u

/**
 * Whether the words between a folder and a file join the file as a second location. A possessive
 * reads as containment — "~/myrepo and its package.json" names a file inside the folder — so the
 * folder alone covers what was typed.
 */
function besideTheFolder(words: string): boolean {
  return SECOND_LOCATION.test(words) && !POSSESSED_FILE.test(words)
}

function normalizedTarget(target: NamedTarget, preserveCase: boolean): string {
  const spelling = preserveCase ? target.text : target.text.toLowerCase()
  const normalized = spelling.replace(HOME_PREFIX, "~")

  return target.quoted ? normalized : normalized.replace(TRAILING_PUNCTUATION, "")
}

function namedTargets(
  policy: string,
  effect: PermissionEffect,
): {
  targets: string[]
  mixed: boolean
  droppedFileNames: boolean
  tooLong: boolean
  action: string
} {
  const quoted = quotedTargets(policy)
  const urls = outside(namedOf(policy, URL_IN_TEXT), quoted)
  const knownLocations = [...quoted, ...urls]
  const addresses = outside(namedOf(policy, EMAIL_IN_TEXT), knownLocations)
  const paths = outside(namedOf(policy, PATH_IN_TEXT), knownLocations)
  const domains = namedOf(policy, DOMAIN_IN_TEXT)
  const quotedUrls = quoted.filter((target) => /^https?:\/\//iu.test(target.text))
  const quotedPaths = quoted.filter((target) => !/^https?:\/\//iu.test(target.text))
  const kinds = [addresses, [...urls, ...quotedUrls], [...paths, ...quotedPaths], domains]
  const first = kinds.findIndex((named) => named.length > 0)
  const chosen = (kinds[first] ?? []).toSorted((left, right) => left.at - right.at)
  const extra = first < 0 ? [] : outside(kinds.slice(first + 1).flat(), chosen)
  const lowered = policy.toLowerCase()

  // A rule may name a file beside a folder, so a bare file name matched as a domain is read as the
  // path it is. A Never gains a wall for it; an Always must never gain a target the words did not
  // name as a location, so there the file name is only what the folder already holds.
  const fileNames = first === 2 ? extra.filter((target) => FILE_NAME.test(target.text)) : []
  const promoted = effect === "deny" ? fileNames : []
  const mixed = extra.some((target) => !fileNames.includes(target))
  // An allow covers what sits inside the folder it names, so a file the words put *inside* that
  // folder is already covered and the folder alone is saved. A file the words join to the folder as
  // a second location — "~/myrepo and package.json" — is one the rule cannot cover without widening
  // the allow to that file name at every root, so the rule is refused instead of saving half of it.
  const droppedFileNames =
    effect === "allow" &&
    fileNames.some((name) =>
      chosen.some((folder) => besideTheFolder(between(name, folder, lowered))),
    )
  const targets = new Set<string>()
  let tooLong = false

  for (const target of [...chosen, ...promoted]) {
    const normalized = normalizedTarget(target, first === 1 || first === 2)

    if (!normalized) continue

    if (normalized.length > MAX_TARGET_LENGTH) tooLong = true

    targets.add(normalized)
  }

  const action = [...chosen, ...extra]
    .toSorted((left, right) => right.at - left.at)
    .reduce(
      (text, target) => `${text.slice(0, target.at)} ${text.slice(target.at + target.text.length)}`,
      policy,
    )

  return { targets: [...targets], mixed, droppedFileNames, tooLong, action }
}

/** Compiles a plain-English policy into matchable structure. Conservative: no structure, no match. */
export function compileStandingRule(
  policy: string,
  effect: PermissionEffect = "deny",
): CompiledStandingRule {
  const named = namedTargets(policy, effect)

  return {
    category: inferActionCategory(named.action),
    toolPattern: null,
    targetGlobs: named.targets,
    mixedTargetKinds: named.mixed,
    droppedFileNames: named.droppedFileNames,
    tooLongTarget: named.tooLong,
  }
}

/** Recover the spelling of a pre-list target whose compiler dropped its case and home prefix. */
export function legacyStandingTargets(
  policy: string,
  effect: PermissionEffect,
  legacyTarget: string | null | undefined,
): string[] {
  if (!legacyTarget) return []

  const compiled = compileStandingRule(policy, effect)
  const [target] = compiled.targetGlobs

  if (compiled.targetGlobs.length !== 1 || !target || compiled.mixedTargetKinds)
    return [legacyTarget]

  const legacySpelling = target.replace(HOME_PREFIX, "").toLowerCase()

  return [legacySpelling === legacyTarget.toLowerCase() ? target : legacyTarget]
}

/** Whether a text fragment occurs in a target, with `*` wildcards, ignoring case. Pure. */
export function globMatchesText(glob: string, text: string): boolean {
  return globToRegExp(`*${glob}*`).test(text)
}

/** How strictly a Never may match: by default an unreadable or missing destination counts. */
export interface StandingMatchOptions {
  /**
   * Only an actual match counts: the tool the rule names, or a target the call really reaches. A
   * rule's category alone, or a call that names no destination, does not. Used for the internal
   * helpers, which carry no destination and would otherwise trip every category-wide wall.
   */
  strict?: boolean | undefined
}

/**
 * Whether a structured rule covers this action. `general` matches any category. Pure.
 *
 * A rule bound to a tool is decided by that tool alone: its stored category came from its words,
 * and some tools take their category from their arguments, so reading the category here would let
 * a Never about a tool miss the same tool used for something else. A Never that names a target
 * follows the target into any kind of call: `Never edit ~/taxes` blocks a shell redirect or a
 * connector write into `~/taxes` too, because the category the call was read as is a guess and the
 * target is not.
 */
export function standingRuleCovers(
  rule: {
    category: ActionCategory
    toolPattern?: string | null | undefined
    targetGlobs?: readonly string[] | undefined
    bound?: boolean | undefined
  },
  toolName: string,
  input: unknown,
  category: ActionCategory,
  mode: "allow" | "deny",
  options: StandingMatchOptions = {},
): boolean {
  const globs = rule.targetGlobs ?? []

  if (rule.toolPattern) {
    if (!globToRegExp(rule.toolPattern).test(toolName)) return false
  } else if (options.strict || (rule.category !== "general" && rule.category !== category)) {
    return mode === "deny" && globs.length > 0 && denyNamesTarget(globs, rule.category, input)
  }

  if (globs.length > 0) {
    const covers =
      mode === "deny" ? denyCovers(globs, category, input) : allowCovers(globs, category, input)

    if (!covers) return false
  }

  if (rule.toolPattern || globs.length > 0) return true

  // A rule with no matcher is a Never bound to its category at save time, and the worst case is
  // that it blocks more than the person meant, which only takes permission away. A row written
  // before binding existed matches nothing here: it is prose the reviewers read.
  return mode === "deny" && rule.category !== "general" && rule.bound === true
}

/**
 * Whether an allow covers the call: it has to name every destination the call reaches, so a rule
 * saved for a set of recipients never carries a call that also addresses someone else. A call that
 * names no destination is not covered. Fields are read at any depth and without case, and any
 * other value that is itself an address list (for an address rule) or a path or URL (for a location
 * rule) has to be covered too: a destination in a field the matcher has no name for is still one.
 */
function allowCovers(globs: readonly string[], category: ActionCategory, input: unknown): boolean {
  if (isAddressRule(globs, category)) {
    const { addresses, complete } = readRecipients(category, input, "allow")
    const reached = [...addresses, ...addressValues(input)]

    return (
      complete &&
      addresses.length > 0 &&
      reached.every((address) => globs.some((glob) => addressMatches(glob, address, "allow")))
    )
  }

  const targets = locationTargets(category, input)
  const reached = [...targets, ...locationValues(input)]

  return (
    targets.length > 0 &&
    reached.every((target) => globs.some((glob) => targetMatches(glob, target, "allow")))
  )
}

/** A Never applies when any destination matches or an address destination is unreadable. */
function denyCovers(globs: readonly string[], category: ActionCategory, input: unknown): boolean {
  if (isAddressRule(globs, category)) {
    const { addresses, complete } = readRecipients(category, input, "deny")

    return (
      !complete ||
      addresses.length === 0 ||
      [...addresses, ...addressValues(input)].some((address) =>
        globs.some((glob) => addressMatches(glob, address, "deny")),
      )
    )
  }

  const targets = locationTargets(category, input)

  return (
    targets.length === 0 ||
    denyLocations([...targets, ...locationValues(input)]).some((target) =>
      globs.some((glob) => targetMatches(glob, target, "deny")),
    )
  )
}

/**
 * Whether a Never's targets appear in a call of another category: an address in any recipient
 * field, at any depth, or a location in any destination field or path- or URL-shaped value. Only a real match counts here: a call that
 * names nothing is not about the rule's target just because it is some other kind of action.
 */
function denyNamesTarget(
  globs: readonly string[],
  ruleCategory: ActionCategory,
  input: unknown,
): boolean {
  if (isAddressRule(globs, ruleCategory)) {
    // Only a recipient field counts here: a file named after an address is not mail to it.
    const { addresses } = readRecipients(ruleCategory, input, "deny")

    return addresses.some((address) => globs.some((glob) => addressMatches(glob, address, "deny")))
  }

  return denyLocations([...locationTargets(null, input), ...locationValues(input)]).some((target) =>
    globs.some((glob) => targetMatches(glob, target, "deny")),
  )
}

function isAddressRule(globs: readonly string[], category: ActionCategory): boolean {
  return globs.every(
    (glob) => !glob.includes("/") && (glob.includes("@") || ADDRESS_CATEGORIES.has(category)),
  )
}

/** Categories whose destinations are addresses, where an unreadable destination fails the wall. */
const ADDRESS_CATEGORIES = new Set<ActionCategory>([
  "external_communication",
  "financial_or_commitment",
])
