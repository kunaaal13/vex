import { z } from "zod"

import { BotId } from "../bots/schema"

/** A skill in the user's library. `global` skills reach every bot. */
export const Skill = z.object({
  id: z.int(),
  name: z.string(),
  description: z.string(),
  body: z.string(),
  /** Where it was imported from, if anywhere. */
  source: z.string().nullable(),
  global: z.boolean(),
  updatedAt: z.int(),
  /** The commit an installed skill was reviewed at; null for local skills and sites. */
  version: z.string().nullable(),
  /** The digest of an installed skill's files; null once edited here. */
  digest: z.string().nullable(),
  /** Its other files (references, scripts), by path. */
  files: z.array(z.string()),
})

export type Skill = z.infer<typeof Skill>

/** A whole `SKILL.md`, pasted or edited. A skill with the same name is replaced. */
export const SaveSkillInput = z.object({
  markdown: z.string().min(10).max(200_000),
  /** When editing: the skill being replaced (its name may change). */
  id: z.int().optional(),
})

export type SaveSkillInput = z.infer<typeof SaveSkillInput>

/** What the user pasted to add skills: an npx skills add command, a GitHub repo or link, a site. */
export const PreviewSkillsInput = z.object({ input: z.string().trim().min(1).max(1000) })

export type PreviewSkillsInput = z.infer<typeof PreviewSkillsInput>

/** One skill found at a source, for the user to read before installing. */
export const FoundSkillPreview = z.object({
  name: z.string(),
  description: z.string(),
  /** Its instructions (SKILL.md after the frontmatter), as the bot would read them. */
  body: z.string(),
  digest: z.string(),
  /** Its other files, by path, and what was left out (binary or too large). */
  files: z.array(z.string()),
  skipped: z.array(z.string()),
  /** Against the library: not there, the same files already, or a different version. */
  status: z.enum(["new", "installed", "changed"]),
})

export type FoundSkillPreview = z.infer<typeof FoundSkillPreview>

/** What a source holds at one version (a commit; empty for sites). */
export const SkillPreview = z.object({
  source: z.string(),
  version: z.string(),
  skills: z.array(FoundSkillPreview),
})

export type SkillPreview = z.infer<typeof SkillPreview>

/**
 * Install the skills the user ticked, exactly as reviewed: the source is fetched again at `version`
 * and a skill whose digest changed since is not installed.
 */
export const InstallSkillsInput = z.object({
  source: z.string().min(1).max(1000),
  version: z.string().max(80),
  picks: z
    .array(z.object({ name: z.string(), digest: z.string() }))
    .min(1)
    .max(30),
  global: z.boolean(),
})

export type InstallSkillsInput = z.infer<typeof InstallSkillsInput>

export const SkillIdInput = z.object({ id: z.int() })

export type SkillIdInput = z.infer<typeof SkillIdInput>

export const SetSkillGlobalInput = z.object({ id: z.int(), global: z.boolean() })

export type SetSkillGlobalInput = z.infer<typeof SetSkillGlobalInput>

export const SetBotSkillsInput = z.object({ botId: BotId, skillIds: z.array(z.int()).max(200) })

export type SetBotSkillsInput = z.infer<typeof SetBotSkillsInput>
