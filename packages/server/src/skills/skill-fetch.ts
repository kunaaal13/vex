import { isArray, isObject, isString } from "@vex/core/shared/guards"
import {
  type ArchiveFile,
  findSkills,
  type FoundSkill,
  parseTar,
  pickSkills,
  sha256,
  stripRoot,
  toFoundSkill,
} from "@vex/core/skills/skill-bundle"
import {
  type GithubSkillRef,
  type SiteSkillRef,
  type SkillRef,
  SkillSourceError,
  skillSource,
} from "@vex/core/skills/skill-ref"

/** Largest archive read, after decompressing. */
const MAX_ARCHIVE_BYTES = 48 * 1024 * 1024

/** Skills read from one site's index at most; each is a fetch. */
const MAX_SITE_SKILLS = 30

/** What a skill source holds, at one version. */
export interface SkillBundle {
  /** Where it came from, as text `parseSkillRef` reads back. */
  source: string
  /** The commit (GitHub) the skills were read at; empty for sites, which have no versions. */
  version: string
  skills: FoundSkill[]
}

interface ByteReader {
  read(): Promise<
    { done: true; value?: Uint8Array | undefined } | { done: false; value: Uint8Array }
  >
}

/** Copies a byte stream into a writer, closing it at the end and aborting it on a failure. */
async function feed(
  source: ByteReader,
  sink: WritableStreamDefaultWriter<BufferSource>,
): Promise<void> {
  try {
    for (;;) {
      const { done, value } = await source.read()

      if (done) break

      await sink.write(new Uint8Array(value))
    }

    await sink.close()
  } catch (cause) {
    await sink.abort(cause).catch(() => undefined)
  }
}

/** Decompresses a gzip stream, stopping past `MAX_ARCHIVE_BYTES`. */
async function gunzip(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const gzip = new DecompressionStream("gzip")
  const reader = gzip.readable.getReader()

  // Feeds the download in; a broken download aborts the decompressor, which the reads below see.
  void feed(body.getReader(), gzip.writable.getWriter())
  const chunks: Uint8Array[] = []
  let total = 0

  for (;;) {
    const { done, value } = await reader.read()

    if (done) break

    total += value.length

    if (total > MAX_ARCHIVE_BYTES) {
      await reader.cancel()

      throw new SkillSourceError("That archive is too large to read.")
    }

    chunks.push(value)
  }

  const out = new Uint8Array(total)
  let at = 0

  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }

  return out
}

/**
 * A GitHub repo's skills at `version` (a commit), or at its ref (default branch) when none is given.
 * Uses codeload, not the REST API, whose unauthenticated limit is shared by every Worker.
 */
async function fetchGithub(ref: GithubSkillRef, version: string | null): Promise<SkillBundle> {
  const at = version ?? ref.ref ?? "HEAD"

  const response = await fetch(
    `https://codeload.github.com/${ref.owner}/${ref.repo}/tar.gz/${encodeURIComponent(at)}`,
  )

  if (response.status === 404) {
    throw new SkillSourceError(`Could not find ${ref.owner}/${ref.repo}. Is it a public repo?`)
  }

  if (!response.ok || !response.body) {
    throw new SkillSourceError(`GitHub answered ${response.status}. Try again.`)
  }

  const { files, commit } = parseTar(await gunzip(response.body))
  const folder = ref.path ? `${ref.path.replace(/\/$/, "")}/` : ""
  const within = stripRoot(files).filter((file) => file.path.startsWith(folder))
  const skills = await findSkills(within)
  const where = `${ref.owner}/${ref.repo}${ref.path ? `/${ref.path}` : ""}`

  if (skills.length === 0) {
    throw new SkillSourceError(`No skills in ${where}. A skill is a folder with a SKILL.md.`)
  }

  return {
    source: skillSource(ref),
    version: version ?? commit,
    skills: pickSkills(skills, ref.skills),
  }
}

/** One entry of a site's Agent Skills index. */
interface IndexEntry {
  name: string
  type: string
  url: string
  digest: string
}

function toEntry(value: unknown): IndexEntry | null {
  if (!isObject(value)) return null

  const { name, type, url, digest } = value

  if (!isString(name) || !isString(type) || !isString(url) || !isString(digest)) return null

  return { name, type, url, digest }
}

/** A site's index at `/.well-known/agent-skills/` (or `/skills/`), under the path or the origin. */
async function fetchIndex(
  url: string,
): Promise<{ indexUrl: string; entries: IndexEntry[] } | null> {
  const bases = new Set([url.replace(/\/$/, ""), new URL(url).origin])

  for (const base of bases) {
    for (const dir of ["agent-skills", "skills"]) {
      const indexUrl = `${base}/.well-known/${dir}/index.json`
      const response = await fetch(indexUrl).catch(() => null)

      if (!response?.ok) continue

      const index: unknown = await response.json().catch(() => null)

      // Indexes from before schema 0.2 had no digests, so nothing in them could be checked.
      if (isObject(index) && isString(index.$schema) && isArray(index.skills)) {
        return { indexUrl, entries: index.skills.flatMap((entry) => toEntry(entry) ?? []) }
      }
    }
  }

  return null
}

/** One skill from a site, refused unless it matches the digest the index publishes. */
async function fetchSiteSkill(entry: IndexEntry, indexUrl: string): Promise<FoundSkill | null> {
  const response = await fetch(new URL(entry.url, indexUrl))

  if (!response.ok)
    throw new SkillSourceError(`${entry.name}: the site answered ${response.status}.`)

  const bytes = new Uint8Array(await response.arrayBuffer())

  if (`sha256:${await sha256(bytes)}` !== entry.digest) {
    throw new SkillSourceError(
      `${entry.name} does not match the digest its site publishes, so it was not read.`,
    )
  }

  if (entry.type === "skill-md") {
    const raw = new TextDecoder().decode(bytes)

    return toFoundSkill(raw, "", [])
  }

  if (entry.type !== "archive" || !/\.(tar\.gz|tgz)$/.test(entry.url)) return null

  const body = new Response(bytes).body

  if (!body) return null

  const files: ArchiveFile[] = parseTar(await gunzip(body)).files
  const [skill] = await findSkills(files)

  return skill ?? null
}

/** A site's published skills, each checked against its index digest. */
async function fetchSite(ref: SiteSkillRef): Promise<SkillBundle> {
  const index = await fetchIndex(ref.url)
  const host = new URL(ref.url).host

  if (!index)
    throw new SkillSourceError(`${host} does not publish skills at /.well-known/agent-skills/.`)

  const wanted = new Set(ref.skills)
  const entries = index.entries.filter((entry) => wanted.size === 0 || wanted.has(entry.name))

  if (entries.length === 0) {
    const available = index.entries
      .slice(0, 20)
      .map((entry) => entry.name)
      .join(", ")

    throw new SkillSourceError(
      `No skill named ${ref.skills.join(", ")} there. It has: ${available}.`,
    )
  }

  const found = await Promise.all(
    entries.slice(0, MAX_SITE_SKILLS).map(async (entry) => fetchSiteSkill(entry, index.indexUrl)),
  )

  const skills = found.filter((skill) => skill !== null)

  if (skills.length === 0) throw new SkillSourceError("None of the skills there could be read.")

  return { source: skillSource(ref), version: "", skills }
}

/**
 * What a skill source holds. `version` pins a GitHub repo to the commit the user reviewed; sites
 * have no versions, so their digests are what pins them.
 */
export function fetchSkillBundle(
  ref: SkillRef,
  version: string | null = null,
): Promise<SkillBundle> {
  if (ref.kind === "github") return fetchGithub(ref, version || null)

  return fetchSite(ref)
}
