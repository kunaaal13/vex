/**
 * Where skills come from, read from what the user pastes: an `npx skills add …` command, a GitHub
 * repo (`owner/repo`, a repo, tree or blob link, `git@github.com:owner/repo`), a skills.sh page, or a
 * site that publishes `/.well-known/agent-skills/index.json`. Commands are only parsed, never run.
 * Pure.
 */

/** A GitHub repository, optionally at a branch, tag or commit and under one folder. */
export interface GithubSkillRef {
  kind: "github"
  owner: string
  repo: string
  ref?: string
  path?: string
  /** Skill names asked for (`--skill`); empty: every skill found. */
  skills: string[]
}

/** A site that publishes an Agent Skills index. */
export interface SiteSkillRef {
  kind: "site"
  url: string
  skills: string[]
}

export type SkillRef = GithubSkillRef | SiteSkillRef

/** What the user pasted makes no sense, in words they can act on. */
export class SkillSourceError extends Error {}

const LAUNCHERS = new Set(["npx", "pnpx", "bunx"])
const SKILLS_CLI = /^skills(@.+)?$/
const SUBCOMMANDS = new Set(["add", "install", "a", "i"])
const SHORTHAND = /^([\w-]+)\/([\w.-]+?)(?:\.git)?(?:@([\w.-]+))?(?:\/(.+))?$/
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i
const SSH_REPO = /^git@github\.com:([\w-]+)\/([\w.-]+?)(?:\.git)?$/
const LIST_FLAGS = new Set(["-s", "--skill"])
const VALUE_FLAGS = new Set(["-a", "--agent"])

/** Words of a command line, with quotes removed. */
function tokenize(text: string): string[] {
  return (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((token) =>
    token.replace(/^["']|["']$/g, ""),
  )
}

/** Drops the shell prompt, the launcher (`npx`, `pnpm dlx`, …) and `skills add`. */
function dropCommand(tokens: readonly string[]): string[] {
  let rest = tokens[0] === "$" ? tokens.slice(1) : [...tokens]

  if (LAUNCHERS.has(rest[0] ?? "")) rest = rest.slice(1)
  else if ((rest[0] === "pnpm" || rest[0] === "yarn") && rest[1] === "dlx") rest = rest.slice(2)

  while (rest[0]?.startsWith("-")) rest = rest.slice(1)

  if (!SKILLS_CLI.test(rest[0] ?? "")) return rest

  rest = rest.slice(1)

  return SUBCOMMANDS.has(rest[0] ?? "") ? rest.slice(1) : rest
}

/** Owner, repo and (for tree and blob links) ref and folder, from a github.com link. */
function githubFromUrl(url: URL): Omit<GithubSkillRef, "kind" | "skills"> {
  const [owner, rawRepo, kind, ref, ...path] = url.pathname.split("/").filter(Boolean)

  if (!owner || !rawRepo) throw new SkillSourceError("That GitHub link has no repository in it.")

  const repo = rawRepo.replace(/\.git$/, "")

  if (kind !== "tree" && kind !== "blob") return { owner, repo }

  const folder = (kind === "blob" ? path.slice(0, -1) : path).join("/")

  const github: Omit<GithubSkillRef, "kind" | "skills"> = { owner, repo }

  if (ref) github.ref = ref

  if (folder) github.path = folder

  return github
}

/** Where a pasted target points, plus a skill it names (`owner/repo@skill`, a skills.sh page). */
interface ParsedTarget {
  ref: SkillRef
  skill: string | null
}

/** Where one target (the first non-flag word) points, plus a skill it names. */
function parseTarget(target: string): ParsedTarget {
  const ssh = SSH_REPO.exec(target)

  if (ssh?.[1] && ssh[2]) {
    return { ref: { kind: "github", owner: ssh[1], repo: ssh[2], skills: [] }, skill: null }
  }

  if (/^https?:\/\//i.test(target)) return fromLink(target)

  if (DOMAIN.test(target))
    return { ref: { kind: "site", url: `https://${target}`, skills: [] }, skill: null }

  const short = SHORTHAND.exec(target)

  if (short?.[1] && short[2]) {
    const path = short[4]
    const ref: GithubSkillRef = { kind: "github", owner: short[1], repo: short[2], skills: [] }

    if (path) ref.path = path

    return { ref, skill: short[3] ?? null }
  }

  throw new SkillSourceError(
    `Could not read "${target}". Paste an npx skills add command, a GitHub repo or a site that publishes skills.`,
  )
}

/** A pasted http(s) link: GitHub, a skills.sh listing (its skill lives in the repo), or a site. */
function fromLink(target: string): ParsedTarget {
  let url: URL

  try {
    url = new URL(target)
  } catch {
    throw new SkillSourceError(`"${target}" is not a valid link.`)
  }

  const host = url.hostname.replace(/^www\./, "")

  if (host === "github.com")
    return { ref: { kind: "github", ...githubFromUrl(url), skills: [] }, skill: null }

  if (host === "skills.sh") {
    const [owner, repo, skill] = url.pathname.split("/").filter(Boolean)

    if (owner && repo)
      return { ref: { kind: "github", owner, repo, skills: [] }, skill: skill ?? null }
  }

  return {
    ref: { kind: "site", url: `https://${url.host}${url.pathname}`, skills: [] },
    skill: null,
  }
}

/**
 * Reads what the user pasted into a skill source. `--skill a b` (or `--skill=a`) picks skills;
 * `-y`, `-g`, `--agent` and other flags change nothing here: the user always reviews first.
 * Throws `SkillSourceError` when it makes no sense.
 */
export function parseSkillRef(input: string): SkillRef {
  const line = input
    .replaceAll("`", " ")
    .split("\n")
    .map((text) => text.trim())
    .find(Boolean)

  const tokens = dropCommand(tokenize(line ?? ""))
  const skills: string[] = []
  let target: string | null = null

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index] ?? ""

    if (LIST_FLAGS.has(token)) {
      while (tokens[index + 1] && !tokens[index + 1]?.startsWith("-"))
        skills.push(tokens[++index] ?? "")
    } else if (token.startsWith("--skill=")) {
      skills.push(token.slice("--skill=".length))
    } else if (VALUE_FLAGS.has(token)) {
      while (tokens[index + 1] && !tokens[index + 1]?.startsWith("-")) index++
    } else if (!token.startsWith("-")) {
      target ??= token
    }
  }

  if (!target)
    throw new SkillSourceError("Paste an npx skills add command, a GitHub repo or a site.")

  const { ref, skill } = parseTarget(target)
  const wanted = [...skills, ...(skill ? [skill] : [])].filter((name) => name && name !== "*")

  return { ...ref, skills: wanted }
}

/** Where a ref points, as text `parseSkillRef` reads back (without the skills it picked). */
export function skillSource(ref: SkillRef): string {
  if (ref.kind === "site") return ref.url

  const at = ref.ref ? `/tree/${ref.ref}` : ""
  const folder = ref.path ? `${at ? "" : "/tree/HEAD"}/${ref.path}` : ""

  return `https://github.com/${ref.owner}/${ref.repo}${at}${folder}`
}
