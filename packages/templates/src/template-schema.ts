import { BotFace, OrbLook } from "@vex/protocol/bot-avatars"
import { Bot, BotId, McpDirectoryEntry, StarterPrompts } from "@vex/protocol/hub-socket"
import { RoutineSchedule } from "@vex/protocol/routines"
import { parseSkillMd } from "@vex/skills/skill-md"
import { z } from "zod"

/**
 * Bot templates: installable bots as data. A template carries what a bot is (role, look, engine,
 * skills' text, the MCP servers it needs, routines, starter prompts) and never what a bot has
 * gathered (memory, chats, webhook secrets, keys, tokens).
 */

/** The gallery's category tabs, in display order. */
export const TEMPLATE_CATEGORIES = [
  "Engineering",
  "Sales",
  "Marketing",
  "Design",
  "Personal",
  "People",
  "Product",
  "Operations",
] as const

export const TemplateCategory = z.enum(TEMPLATE_CATEGORIES)

export type TemplateCategory = z.infer<typeof TemplateCategory>

/** Built-in ids are slugs (`researcher`); published ones are `pub-<uuid>`. */
export const TemplateId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "Unknown template")

export type TemplateId = z.infer<typeof TemplateId>

/** A whole `SKILL.md` (frontmatter with name and description, then the instructions). */
export const TemplateSkillMd = z
  .string()
  .max(40_000)
  .refine((text) => parseSkillMd(text).ok, "Each skill must be a valid SKILL.md")

/** A routine a template adds. Installed paused: nothing runs until the user turns it on. */
export const TemplateRoutine = z.object({
  name: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(8000),
  schedule: RoutineSchedule,
  /** IANA timezone; installing in the gallery reads it in the user's own timezone instead. */
  timezone: z.string().min(1).max(64),
  checkIn: z.boolean().default(false),
})

export type TemplateRoutine = z.infer<typeof TemplateRoutine>

/** One installable bot. The source of truth for built-in rows and published rows alike. */
export const BotTemplate = z.object({
  id: TemplateId,
  name: z.string().trim().min(1).max(40),
  category: TemplateCategory,
  /** One line under the name on the card. */
  tagline: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(2000),
  /** Display name of whoever made it ("Vex" for built-ins). */
  creator: z.string().trim().min(1).max(80),
  avatar: BotFace,
  /** The bot's role brief (also seeds its MEMORY.md, like a hand-made bot). */
  role: z.string().trim().max(2000),
  /**
   * An engine the template works best on (e.g. a coding CLI), used only when the user can run it.
   * Usually absent: installs put the bot on the user's own usual engine. Never shown in the gallery.
   */
  engineId: z.string().min(1).optional(),
  skills: z.array(TemplateSkillMd).max(8),
  /** Ids from the curated MCP directory (`FEATURED_MCP_SERVERS`), never custom URLs. */
  mcpServers: z.array(z.string().min(1).max(64)).max(8),
  routines: z.array(TemplateRoutine).max(5),
  starterPrompts: StarterPrompts,
})

export type BotTemplate = z.infer<typeof BotTemplate>

/** A template's MCP server as the gallery shows it: from the directory, plus whether it is connected. */
export const TemplateServer = McpDirectoryEntry.pick({
  id: true,
  title: true,
  url: true,
  auth: true,
}).extend({ connected: z.boolean() })

export type TemplateServer = z.infer<typeof TemplateServer>

/** A template as the browser lists it (`UserHub.listTemplates`). */
export const TemplateListing = BotTemplate.extend({
  source: z.enum(["builtin", "published"]),
  /** True when the signed-in user published it (they may update or unpublish it). */
  mine: z.boolean(),
  /** For published templates: the bot it was published from, when it is the user's own. */
  sourceBotId: BotId.nullable(),
  updatedAt: z.int().nullable(),
  /** False when there are no unused patterns left to preview in the gallery. */
  hasAvatarPreview: z.boolean().optional(),
  /** Each skill's name and description, read from its SKILL.md. */
  skillSummaries: z.array(z.object({ name: z.string(), description: z.string() })),
  servers: z.array(TemplateServer),
})

export type TemplateListing = z.infer<typeof TemplateListing>

export const TemplateIdInput = z.object({ templateId: TemplateId })

export type TemplateIdInput = z.infer<typeof TemplateIdInput>

/** Add a bot from a template. `timezone` (the browser's) replaces the routines' own. */
export const InstallTemplateInput = z.object({
  templateId: TemplateId,
  timezone: z.string().min(1).max(64).optional(),
  avatar: OrbLook.optional(),
  /** Set by the gallery renderer: install the exact face it showed, without retinting. */
  avatarFinal: z.boolean().optional(),
})

export type InstallTemplateInput = z.infer<typeof InstallTemplateInput>

/** What an install made, and what the user still has to do. */
export const InstallTemplateResult = z.object({
  bot: Bot,
  /** Required servers the user has not connected yet (Settings → Connectors). */
  missingServers: z.array(TemplateServer),
  /** Skill names added to the library; skills the user already had are reused, not copied. */
  skillsAdded: z.array(z.string()),
  /** Routines created, all paused. */
  routinesAdded: z.int().nonnegative(),
})

export type InstallTemplateResult = z.infer<typeof InstallTemplateResult>

/** Publish (or update) a template from one of the user's bots. The rest is read from the bot. */
export const PublishTemplateInput = z.object({
  botId: BotId,
  category: TemplateCategory,
  tagline: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(2000),
  /** Defaults to the bot's own starter prompts. */
  starterPrompts: StarterPrompts.optional(),
})

export type PublishTemplateInput = z.infer<typeof PublishTemplateInput>

export const BotTemplateInput = z.object({ botId: BotId })

export type BotTemplateInput = z.infer<typeof BotTemplateInput>
