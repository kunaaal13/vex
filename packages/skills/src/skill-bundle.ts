import { parseSkillMd, skillSlug } from "./skill-md"
import { SkillSourceError } from "./skill-ref"

/**
 * Skills found in an archive (a GitHub repo's tarball or a site's skill archive): every folder with
 * a `SKILL.md` is a skill and the text files beside it are its resources. Nothing here fetches or
 * runs anything; digests use WebCrypto. Pure.
 */

/** Largest file a skill keeps; a skill is instructions, not data. */
export const MAX_SKILL_FILE_BYTES = 256 * 1024

/** Largest total of one skill's files. */
export const MAX_SKILL_BYTES = 1024 * 1024

const SKILL_FILE = "SKILL.md"

/** Beside a root `SKILL.md`, only these folders count (the rest is the repo itself). */
const ROOT_RESOURCE = /^(references|scripts|assets)\//

const IGNORED_PATH = /(^|\/)(node_modules|\.git|__MACOSX)\//

/** One file of a skill, relative to its folder; `SKILL.md` first. */
export interface SkillFile {
  path: string
  content: string
}

/** A skill as found: its frontmatter, files, what was left out, and the digest of its files. */
export interface FoundSkill {
  name: string
  description: string
  files: SkillFile[]
  /** Paths left out: binary, too large, or past the size limit. */
  skipped: string[]
  digest: string
}

/** A regular file from an archive. */
export interface ArchiveFile {
  path: string
  bytes: Uint8Array
}

const decoder = new TextDecoder()
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false })

function field(bytes: Uint8Array, start: number, length: number): string {
  const end = bytes.subarray(start, start + length).indexOf(0)

  return decoder.decode(bytes.subarray(start, end === -1 ? start + length : start + end))
}

/** pax extended header records: "<length> <key>=<value>\n". */
function paxRecords(bytes: Uint8Array): Map<string, string> {
  const records = new Map<string, string>()
  let at = 0

  while (at < bytes.length) {
    let space = at

    while (space < bytes.length && bytes[space] !== 32) space++

    const length = Number(decoder.decode(bytes.subarray(at, space)))

    if (!length) break

    const record = decoder.decode(bytes.subarray(space + 1, at + length - 1))
    const equals = record.indexOf("=")

    if (equals > 0) records.set(record.slice(0, equals), record.slice(equals + 1))

    at += length
  }

  return records
}

/** What `parseTar` reads from a tar: its regular files and the commit `git archive` wrote into it. */
export interface TarContents {
  files: ArchiveFile[]
  commit: string
}

/** The regular files in an (uncompressed) tar, and the commit `git archive` wrote into it. */
export function parseTar(tar: Uint8Array): TarContents {
  const files: ArchiveFile[] = []
  let commit = ""
  let longName: string | null = null
  let at = 0

  while (at + 512 <= tar.length && tar[at] !== 0) {
    const size = Number.parseInt(field(tar, at + 124, 12).trim() || "0", 8)
    const type = String.fromCodePoint(tar[at + 156] || 48)
    const body = tar.subarray(at + 512, at + 512 + size)

    if (type === "g") commit = paxRecords(body).get("comment") ?? commit
    else if (type === "x") longName = paxRecords(body).get("path") ?? longName
    else if (type === "L") longName = field(body, 0, size)
    else {
      if (type === "0") {
        const prefix = field(tar, at + 345, 155)
        const name = field(tar, at, 100)

        files.push({ path: longName ?? (prefix ? `${prefix}/${name}` : name), bytes: body })
      }

      longName = null
    }

    at += 512 + Math.ceil(size / 512) * 512
  }

  return { files, commit }
}

/** Paths in a GitHub tarball start with `<repo>-<ref>/`; drops that folder. */
export function stripRoot(files: readonly ArchiveFile[]): ArchiveFile[] {
  return files.map((file) => ({ ...file, path: file.path.replace(/^[^/]+\//, "") }))
}

/** UTF-8 text, or null for binary (a NUL byte, or bytes that are not UTF-8). */
function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null

  try {
    return strict.decode(bytes)
  } catch {
    return null
  }
}

/** Lowercase hex SHA-256. */
export async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes.slice().buffer)

  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** One hash over a skill's files (sorted by path): the same files always give the same digest. */
export function skillDigest(files: readonly SkillFile[]): Promise<string> {
  const sorted = files.toSorted((a, b) => (a.path < b.path ? -1 : 1))

  return sha256(
    new TextEncoder().encode(sorted.map((file) => `${file.path}\0${file.content}\0`).join("")),
  )
}

/** Whether a resource path is safe to write under a skill's folder. */
export function isSafeSkillPath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 300 &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !path.includes(":") &&
    path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  )
}

/** A skill from its `SKILL.md` text and the files of its folder (`dir`, ending in "/" or empty). */
export async function toFoundSkill(
  raw: string,
  dir: string,
  others: readonly ArchiveFile[],
): Promise<FoundSkill | null> {
  const parsed = parseSkillMd(raw)

  if (!parsed.ok) return null

  const files: SkillFile[] = [{ path: SKILL_FILE, content: raw }]
  const skipped: string[] = []
  let total = raw.length

  for (const file of others) {
    const path = file.path.slice(dir.length)
    const content = file.bytes.length <= MAX_SKILL_FILE_BYTES ? textOf(file.bytes) : null

    if (content === null || !isSafeSkillPath(path) || total + content.length > MAX_SKILL_BYTES) {
      skipped.push(path)
      continue
    }

    total += content.length
    files.push({ path, content })
  }

  return {
    name: parsed.skill.name,
    description: parsed.skill.description,
    files,
    skipped,
    digest: await skillDigest(files),
  }
}

/**
 * Every folder with a `SKILL.md` in `files` as a skill, shallowest first, so a repo's own skill wins
 * over a nested copy with the same name.
 */
export async function findSkills(files: readonly ArchiveFile[]): Promise<FoundSkill[]> {
  const usable = files.filter((file) => !IGNORED_PATH.test(file.path))

  const entries = usable
    .filter((file) => file.path === SKILL_FILE || file.path.endsWith(`/${SKILL_FILE}`))
    .toSorted((a, b) => a.path.split("/").length - b.path.split("/").length)

  const found = new Map<string, FoundSkill>()

  for (const entry of entries) {
    const raw = entry.bytes.length <= MAX_SKILL_FILE_BYTES ? textOf(entry.bytes) : null

    if (raw === null) continue

    const dir = entry.path.slice(0, -SKILL_FILE.length)

    const others = usable.filter(
      (file) =>
        file !== entry &&
        file.path.startsWith(dir) &&
        (dir !== "" || ROOT_RESOURCE.test(file.path)),
    )

    const skill = await toFoundSkill(raw, dir, others)

    if (skill && !found.has(skill.name)) found.set(skill.name, skill)
  }

  return [...found.values()]
}

/** The skills asked for (all when `wanted` is empty), or an error naming what is there. */
export function pickSkills(skills: readonly FoundSkill[], wanted: readonly string[]): FoundSkill[] {
  if (wanted.length === 0) return [...skills]

  const names = new Set(wanted.map(skillSlug))
  const picked = skills.filter((skill) => names.has(skill.name))

  if (picked.length > 0) return picked

  const available = skills
    .slice(0, 20)
    .map((skill) => skill.name)
    .join(", ")

  throw new SkillSourceError(`No skill named ${wanted.join(", ")} there. It has: ${available}.`)
}
