import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Routine } from "@kriyabot/protocol/routines"
import { type SkillDoc, parseSkillMd, toSkillMd } from "@kriyabot/skills/skill-md"
import { FEATURED_MCP_SERVERS } from "@kriyabot/tools/mcp-directory"

import type {
  BotTemplate,
  PublishTemplateInput,
  TemplateListing,
  TemplateServer,
} from "./template-schema"

/** Prefix of every published template id; built-in ids never start with it. */
export const PUBLISHED_PREFIX = "pub-"

/** The skills a template bundles, read from their SKILL.md text; unreadable ones are left out. */
export function templateSkillDocs(template: Pick<BotTemplate, "skills">): SkillDoc[] {
  return template.skills.flatMap((markdown) => {
    const parsed = parseSkillMd(markdown)

    return parsed.ok ? [parsed.skill] : []
  })
}

/**
 * A template's MCP servers as the gallery shows them, each marked connected when the user has a
 * server by that name. Ids missing from the curated directory are left out.
 */
export function templateServers(
  ids: readonly string[],
  connectedNames: ReadonlySet<string>,
): TemplateServer[] {
  return ids.flatMap((id) => {
    const entry = FEATURED_MCP_SERVERS.find((candidate) => candidate.id === id)

    if (!entry) return []

    return [
      {
        id: entry.id,
        title: entry.title,
        url: entry.url,
        auth: entry.auth,
        connected: connectedNames.has(entry.id),
      },
    ]
  })
}

/** A template plus what the browser needs to show it to one user. */
export function toListing(
  template: BotTemplate,
  extras: Pick<TemplateListing, "source" | "mine" | "sourceBotId" | "updatedAt">,
  connectedNames: ReadonlySet<string>,
): TemplateListing {
  return {
    ...template,
    ...extras,
    skillSummaries: templateSkillDocs(template).map(({ name, description }) => ({
      name,
      description,
    })),
    servers: templateServers(template.mcpServers, connectedNames),
  }
}

/**
 * Snapshots a bot as a template: its role, look, engine, the text of its own skills, the
 * directory ids of its MCP servers and its routines' schedules and prompts. Custom server URLs,
 * routine watches, memory, chats, webhooks and keys stay behind. The user's own words (role,
 * skills' name, description and instructions, routine prompts, tagline, description, starter
 * prompts) are copied verbatim: built-in templates follow `writing-for-agents`, published ones are
 * the creator's text as written.
 */
export function snapshotTemplate(input: {
  id: string
  creator: string
  bot: Bot
  publish: PublishTemplateInput
  skills: readonly SkillDoc[]
  serverNames: readonly string[]
  routines: readonly Routine[]
}): BotTemplate {
  const directoryIds = new Set(FEATURED_MCP_SERVERS.map((entry) => entry.id))

  return {
    id: input.id,
    name: input.bot.name,
    category: input.publish.category,
    tagline: input.publish.tagline,
    description: input.publish.description,
    creator: input.creator,
    avatar: input.bot.avatar,
    role: input.bot.role,
    engineId: input.bot.engineId,
    skills: input.skills.slice(0, 8).map(toSkillMd),
    mcpServers: [...new Set(input.serverNames)]
      .filter((name) => directoryIds.has(name))
      .slice(0, 8),
    routines: input.routines.slice(0, 5).map((routine) => ({
      name: routine.name,
      prompt: routine.prompt,
      schedule: routine.schedule,
      timezone: routine.timezone,
      checkIn: routine.checkIn,
    })),
    starterPrompts: input.publish.starterPrompts ?? input.bot.starterPrompts.slice(0, 3),
  }
}
