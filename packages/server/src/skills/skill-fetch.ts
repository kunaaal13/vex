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
import { errorMessage } from "@vex/core/utils/errors"
import { isArray, isObject, isString } from "@vex/core/utils/guards"

import { gunzipBounded, readBoundedBytes, readBoundedText } from "../lib/bounded-body"
import { fetchBounded, type HopCheck, publicHop } from "../lib/bounded-fetch"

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

/** One request to a skill source: the whole exchange ends after this long. */
const FETCH_TIMEOUT_MS = 20_000

/** A GitHub archive download, body included, ends after this long. */
const ARCHIVE_TIMEOUT_MS = 60_000

/** Site skills fetched at once; Workers queue past six open connections anyway. */
const SITE_PARALLEL = 6

/** Largest index or single skill file read from a site. */
const MAX_SITE_FILE_BYTES = 4 * 1024 * 1024

const archiveTooLarge = () => new SkillSourceError("That archive is too large to read.")

/** Decompresses a gzip stream, stopping past `MAX_ARCHIVE_BYTES`. */
function gunzip(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return gunzipBounded(body, MAX_ARCHIVE_BYTES, archiveTooLarge)
}

/** GitHub archives come from codeload only; a redirect anywhere else is refused. */
const codeloadHop: HopCheck = async (url) => {
  if (new URL(url).origin !== "https://codeload.github.com") {
    throw new SkillSourceError("GitHub redirected the download somewhere else.")
  }

  return url
}

/** A site URL fetched with a deadline, every redirect hop checked against private networks. */
function siteFetch(url: string): Promise<Response> {
  return fetchBounded(url, {}, { timeoutMs: FETCH_TIMEOUT_MS, checkHop: publicHop })
}

/**
 * A GitHub repo's skills at `version` (a commit), or at its ref (default branch) when none is given.
 * Uses codeload, not the REST API, whose unauthenticated limit is shared by every Worker.
 */
async function fetchGithub(ref: GithubSkillRef, version: string | null): Promise<SkillBundle> {
  const at = version ?? ref.ref ?? "HEAD"

  const response = await fetchBounded(
    `https://codeload.github.com/${ref.owner}/${ref.repo}/tar.gz/${encodeURIComponent(at)}`,
    {},
    // Codeload answers a branch with a redirect to its commit, on its own host. An archive can be
    // tens of megabytes, so it gets longer than one site file.
    { timeoutMs: ARCHIVE_TIMEOUT_MS, checkHop: codeloadHop },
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
      const response = await siteFetch(indexUrl).catch(() => null)

      if (!response?.ok) {
        void response?.body?.cancel().catch(() => undefined)
        continue
      }

      const index = await readBoundedText(response, MAX_SITE_FILE_BYTES)
        .then((text): unknown => JSON.parse(text))
        .catch(() => null)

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
  const response = await siteFetch(new URL(entry.url, indexUrl).href).catch((cause: unknown) => {
    throw new SkillSourceError(`${entry.name}: ${errorMessage(cause, "the site did not answer")}.`)
  })

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined)

    throw new SkillSourceError(`${entry.name}: the site answered ${response.status}.`)
  }

  const bytes = await readBoundedBytes(
    response,
    MAX_SITE_FILE_BYTES,
    () => new SkillSourceError(`${entry.name} is too large to read.`),
  )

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

  const picked = entries.slice(0, MAX_SITE_SKILLS)
  const found: (FoundSkill | null)[] = []

  for (let start = 0; start < picked.length; start += SITE_PARALLEL) {
    const batch = picked.slice(start, start + SITE_PARALLEL)

    found.push(...(await Promise.all(batch.map((entry) => fetchSiteSkill(entry, index.indexUrl)))))
  }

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
