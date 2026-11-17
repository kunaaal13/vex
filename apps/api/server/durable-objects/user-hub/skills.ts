import { BUNDLED_SKILLS } from "@vex/core/skills/bundled-skills"
import type {
  SetBotSkillsInput,
  SetSkillGlobalInput,
  SaveSkillInput,
  InstallSkillsInput,
  PreviewSkillsInput,
  SkillIdInput,
} from "@vex/core/skills/schema"
import { type SkillPreview, type Skill } from "@vex/core/skills/schema"
import type { FoundSkill } from "@vex/core/skills/skill-bundle"
import { parseSkillMd, type SkillDoc } from "@vex/core/skills/skill-md"
import { parseSkillRef } from "@vex/core/skills/skill-ref"
import { isUndefined } from "@vex/core/utils/guards"
import { SkillRow, toSkill } from "@vex/server/database/user-hub"
import { fetchSkillBundle } from "@vex/server/skills/skill-fetch"
import type { Agent } from "agents"

interface SkillCapabilities {
  storage: DurableObjectStorage
  sql: Agent<Env>["sql"]
}

/** A SKILL.md's instructions without its frontmatter (the whole text if it does not parse). */
function skillBody(markdown: string): string {
  const parsed = parseSkillMd(markdown)

  return parsed.ok ? parsed.skill.body : markdown
}

/** Whether the library has a found skill: not at all, with the same files, or another version. */
function libraryStatus(
  existing: Skill | undefined,
  digest: string,
): "new" | "installed" | "changed" {
  if (!existing) return "new"

  return existing.digest === digest ? "installed" : "changed"
}

/** Owns the skill library, reviewed installs and bot grants. */
export class HubSkills {
  constructor(private readonly deps: SkillCapabilities) {}

  /** Adds each bundled skill once, as a global skill, unless the user has one with that name. */
  seedSkills(): void {
    const now = Date.now()

    for (const skill of BUNDLED_SKILLS) {
      const [seen] = this.deps.sql`SELECT 1 AS seen FROM seeded_skills WHERE name = ${skill.name}`

      if (seen) continue

      this.deps
        .sql`INSERT OR IGNORE INTO skills (name, description, body, source, global, created_at, updated_at)
        VALUES (${skill.name}, ${skill.description}, ${skill.body}, ${"Vex"}, 1, ${now}, ${now})`
      this.deps.sql`INSERT INTO seeded_skills (name) VALUES (${skill.name})`
    }
  }

  listSkills(): Skill[] {
    const paths = new Map<number, string[]>()

    for (const row of this.deps.sql<{ skill_id: number; path: string }>`
      SELECT skill_id, path FROM skill_files ORDER BY path`) {
      paths.set(row.skill_id, [...(paths.get(row.skill_id) ?? []), row.path])
    }

    return SkillRow.array()
      .parse(this.deps.sql`SELECT * FROM skills ORDER BY name`)
      .map((row) => toSkill(row, paths.get(row.id)))
  }

  /** Adds a skill from a whole `SKILL.md`, or replaces the one with that name (or `id`). */
  saveSkill(input: SaveSkillInput, source: string | null = null): Skill {
    const { markdown, id } = input
    const parsed = parseSkillMd(markdown)

    if (!parsed.ok) throw new Error(parsed.error)

    const { name, description, body } = parsed.skill
    const now = Date.now()

    const [clash] = this.deps.sql<{ id: number }>`SELECT id FROM skills WHERE name = ${name}`

    if (!isUndefined(id) && clash && clash.id !== id) {
      throw new Error(`Another skill is already called ${name}`)
    }

    const targetId = id ?? clash?.id

    // Saved here, a skill no longer matches what was installed: it keeps its files, not its digest.
    if (isUndefined(targetId)) {
      this.deps.sql`INSERT INTO skills (name, description, body, source, created_at, updated_at)
        VALUES (${name}, ${description}, ${body}, ${source}, ${now}, ${now})`
    } else {
      this.deps.sql`UPDATE skills SET name = ${name}, description = ${description}, body = ${body},
        source = COALESCE(${source}, source), version = NULL, digest = NULL, updated_at = ${now}
        WHERE id = ${targetId}`
    }

    const saved = this.listSkills().find((skill) => skill.name === name)

    if (!saved) throw new Error("The skill was not saved")

    return saved
  }

  /**
   * What a pasted source holds (an npx skills add command, a GitHub repo or link, a site), for the
   * user to read before installing: each skill's SKILL.md, files, what was left out, and whether the
   * library already has it. Nothing is installed or run.
   */
  async previewSkills(input: PreviewSkillsInput): Promise<SkillPreview> {
    const { input: pasted } = input
    const bundle = await fetchSkillBundle(parseSkillRef(pasted))
    const library = new Map(this.listSkills().map((skill) => [skill.name, skill]))

    return {
      source: bundle.source,
      version: bundle.version,
      skills: bundle.skills.map((skill) => ({
        name: skill.name,
        description: skill.description,
        body: skillBody(skill.files[0]?.content ?? ""),
        digest: skill.digest,
        files: skill.files.slice(1).map((file) => file.path),
        skipped: skill.skipped,
        status: libraryStatus(library.get(skill.name), skill.digest),
      })),
    }
  }

  /**
   * Installs the skills the user ticked, exactly as reviewed: the source is fetched again at the
   * reviewed `version`, and nothing is installed if a skill's digest changed since. `global` gives
   * them to every bot (it never takes a skill away from bots that have it).
   */
  async installSkills(input: InstallSkillsInput): Promise<Skill[]> {
    const { source, version, picks, global } = input
    const bundle = await fetchSkillBundle(parseSkillRef(source), version || null)

    const found = picks.map((pick) => {
      const skill = bundle.skills.find((candidate) => candidate.name === pick.name)

      if (!skill) throw new Error(`${pick.name} is no longer at ${source}. Preview it again.`)

      if (skill.digest !== pick.digest) {
        throw new Error(
          `${pick.name} changed since you reviewed it. Preview it again before installing.`,
        )
      }

      return skill
    })

    const names = this.deps.storage.transactionSync(() =>
      found.map((skill) => this.storeInstalledSkill(skill, bundle.source, bundle.version, global)),
    )

    const installed = new Set(names)

    return this.listSkills().filter((skill) => installed.has(skill.name))
  }

  /** Writes one installed skill (row and files), replacing a skill of the same name. */
  storeInstalledSkill(skill: FoundSkill, source: string, version: string, global: boolean): string {
    const parsed = parseSkillMd(skill.files[0]?.content ?? "")

    if (!parsed.ok) throw new Error(`${skill.name}: ${parsed.error}`)

    const { name, description, body } = parsed.skill
    const now = Date.now()
    const pinned = version || null

    this.deps
      .sql`INSERT INTO skills (name, description, body, source, global, created_at, updated_at, version, digest)
      VALUES (${name}, ${description}, ${body}, ${source}, ${global ? 1 : 0}, ${now}, ${now}, ${pinned}, ${skill.digest})
      ON CONFLICT (name) DO UPDATE SET description = excluded.description, body = excluded.body,
        source = excluded.source, global = MAX(skills.global, excluded.global),
        updated_at = excluded.updated_at, version = excluded.version, digest = excluded.digest`

    const [row] = this.deps.sql<{ id: number }>`SELECT id FROM skills WHERE name = ${name}`

    if (!row) throw new Error(`${name} was not saved`)

    this.deps.sql`DELETE FROM skill_files WHERE skill_id = ${row.id}`

    for (const file of skill.files.slice(1)) {
      this.deps
        .sql`INSERT INTO skill_files (skill_id, path, content) VALUES (${row.id}, ${file.path}, ${file.content})`
    }

    return name
  }

  deleteSkill(input: SkillIdInput): void {
    const { id } = input

    this.deps.sql`DELETE FROM bot_skills WHERE skill_id = ${id}`
    this.deps.sql`DELETE FROM skill_files WHERE skill_id = ${id}`
    this.deps.sql`DELETE FROM skills WHERE id = ${id}`
  }

  setSkillGlobal(input: SetSkillGlobalInput): void {
    const { id, global } = input

    this.deps.sql`UPDATE skills SET global = ${global ? 1 : 0} WHERE id = ${id}`
  }

  setBotSkills(input: SetBotSkillsInput): void {
    const { botId, skillIds } = input
    const known = new Set(this.listSkills().map((skill) => skill.id))

    this.deps.storage.transactionSync(() => {
      this.deps.sql`DELETE FROM bot_skills WHERE bot_id = ${botId}`

      for (const skillId of skillIds) {
        if (known.has(skillId))
          this.deps.sql`INSERT INTO bot_skills (bot_id, skill_id) VALUES (${botId}, ${skillId})`
      }
    })
  }

  /** Gives one skill to one bot (a bot saved it). Global skills need no row. DO RPC. */
  giveSkillToBot(botId: number, skillId: number): void {
    this.deps.sql`INSERT OR IGNORE INTO bot_skills (bot_id, skill_id) VALUES (${botId}, ${skillId})`
  }

  skillIdsOf(botId: number): number[] {
    return this.deps.sql<{ skill_id: number }>`
      SELECT skill_id FROM bot_skills WHERE bot_id = ${botId}`.map((row) => row.skill_id)
  }

  /** The skills a bot has this turn: every global one plus its own. DO RPC for the bot's BotAgent. */
  skillsForBot(botId: number): SkillDoc[] {
    const rows = SkillRow.array().parse(
      this.deps.sql`SELECT * FROM skills
        WHERE global = 1 OR id IN (SELECT skill_id FROM bot_skills WHERE bot_id = ${botId})
        ORDER BY name`,
    )

    return rows.map((row) => {
      const files = this.deps.sql<{ path: string; content: string }>`
        SELECT path, content FROM skill_files WHERE skill_id = ${row.id} ORDER BY path`

      const skill: SkillDoc = { name: row.name, description: row.description, body: row.body }

      if (files.length > 0) skill.files = files.map(({ path, content }) => ({ path, content }))

      return skill
    })
  }
}
