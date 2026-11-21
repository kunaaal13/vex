import { botAgentName } from "@vex/core/auth/access"
import { NO_ORBS_MESSAGE, type BotLook, pickTemplateOrb } from "@vex/core/bots/avatars"
import { type Bot, type CreateBotInput, type UpdateBotInput } from "@vex/core/bots/schema"
import { type SetBotServersInput } from "@vex/core/connectors/mcp/schema"
import { CUSTOM_ENGINE_ID, engineById } from "@vex/core/engines/catalog"
import type { CustomProviderSummary } from "@vex/core/engines/custom-provider"
import { isTimezone } from "@vex/core/routines/schedule"
import { type SaveSkillInput, type Skill } from "@vex/core/skills/schema"
import { toSkillMd } from "@vex/core/skills/skill-md"
import { BUILTIN_TEMPLATES, builtinTemplate } from "@vex/core/templates/builtin-templates"
import type {
  BotTemplateInput,
  InstallTemplateInput,
  PublishTemplateInput,
  TemplateIdInput,
} from "@vex/core/templates/template-schema"
import {
  type BotTemplate,
  type InstallTemplateResult,
  type TemplateListing,
} from "@vex/core/templates/template-schema"
import {
  snapshotTemplate,
  templateServers,
  templateSkillDocs,
  toListing,
} from "@vex/core/templates/template-snapshot"
import { hasKey, isUndefined } from "@vex/core/utils/guards"
import { SkillRow } from "@vex/server/database/user-hub"
import {
  creatorName,
  listPublishedTemplates,
  type PublishedTemplate,
  publishedTemplate,
  savePublishedTemplate,
  templateOfBot,
  unpublishTemplate,
} from "@vex/server/templates/template-store"
import { getAgentByName } from "agents"
import type { Agent } from "agents"

/** Capabilities used by the templates workflows; SQL and storage must share the hub database. */
export interface UserHubTemplatesDependencies {
  sql: Agent<Env>["sql"]
  env: Pick<Env, "DB" | "BOT_AGENT">
  userId: string
  connectorServers: () => Record<string, { name: string }>
  usedBotAvatars: () => BotLook[]
  listBots: () => Bot[]
  getBot: (botId: number) => Bot | null
  createBot: (input: CreateBotInput) => Promise<Bot>
  updateBot: (input: UpdateBotInput) => Bot
  listSkills: () => Skill[]
  saveSkill: (input: SaveSkillInput, source?: string | null) => Skill
  giveSkillToBot: (botId: number, skillId: number) => void
  setBotServers: (input: SetBotServersInput) => void
  /** The user's own endpoint, when one is stored. */
  customProvider: () => CustomProviderSummary | null
}

/** Engines a gallery bot may start on when the user has no bots yet, best first. */
const INSTALL_ENGINE_ORDER = ["claude-code", "codex", "anthropic", "openai", "google", "openrouter"]

/** The engine a gallery bot starts on, and its model when another bot already uses that engine. */
interface InstalledEngine {
  engineId: string
  model?: string
}

/** Owns the user hub’s templates workflows without depending on its transport facade. */
export class UserHubTemplates {
  constructor(private readonly dependencies: UserHubTemplatesDependencies) {}

  /** Names of the user's connected MCP servers: a directory server is connected under its id. */
  private connectedServerNames(): Set<string> {
    return new Set(Object.values(this.dependencies.connectorServers()).map((server) => server.name))
  }

  private publishedListing(published: PublishedTemplate, connected: ReadonlySet<string>) {
    const mine = published.creatorUserId === this.dependencies.userId

    return toListing(
      published.template,
      {
        source: "published",
        mine,
        sourceBotId: mine ? published.sourceBotId : null,
        updatedAt: published.updatedAt,
      },
      connected,
    )
  }

  /** The gallery: built-in templates, then everything published on this instance (newest first). */
  async listTemplates(): Promise<TemplateListing[]> {
    const connected = this.connectedServerNames()
    const published = await listPublishedTemplates(this.dependencies.env.DB)

    const listings = [
      ...BUILTIN_TEMPLATES.map((template) =>
        toListing(
          template,
          { source: "builtin", mine: false, sourceBotId: null, updatedAt: null },
          connected,
        ),
      ),
      ...published.map((entry) => this.publishedListing(entry, connected)),
    ]
    const taken = this.dependencies.usedBotAvatars()

    // Each listing was built above for this answer alone, so its avatar is set in place.
    for (const listing of listings) {
      try {
        const avatar = pickTemplateOrb(listing.name, listing.role, taken, listing.avatar)

        taken.push(avatar)
        listing.avatar = avatar
        listing.hasAvatarPreview = true
      } catch (cause) {
        if (!hasKey(cause, "message") || cause.message !== NO_ORBS_MESSAGE) throw cause

        listing.hasAvatarPreview = false
      }
    }

    return listings
  }

  /** Whether an engine can run for this user now: no key needed, or its key or sign-in is saved. */
  private engineUsable(engineId: string): boolean {
    const engine = engineById(engineId)

    if (!engine) return false

    if (!engine.keyProvider) return true

    // The custom endpoint has its own row, not a preset key.
    if (engine.keyProvider === CUSTOM_ENGINE_ID) return this.dependencies.customProvider() !== null

    const [row] = this.dependencies.sql<{ seen: number }>`
      SELECT 1 AS seen FROM api_keys WHERE provider = ${engine.keyProvider}`

    return !isUndefined(row)
  }

  /**
   * The engine (and model) a template's bot starts on: the template's preferred engine when the user
   * can run it, else the engine most of the user's bots use (with that bot's model), else the first
   * engine they have a sign-in or key for, else Workers AI.
   */
  private installEngine(preferred: string | undefined, newBotId: number): InstalledEngine {
    if (preferred && this.engineUsable(preferred)) return { engineId: preferred }

    const counts = new Map<string, { count: number; model: string }>()

    for (const bot of this.dependencies.listBots()) {
      if (bot.id === newBotId || bot.kind === "vector" || !this.engineUsable(bot.engineId)) continue

      const entry = counts.get(bot.engineId)

      counts.set(bot.engineId, { count: (entry?.count ?? 0) + 1, model: entry?.model ?? bot.model })
    }

    const [usual] = [...counts.entries()].toSorted((a, b) => b[1].count - a[1].count)

    if (usual) return { engineId: usual[0], model: usual[1].model }

    const signedIn = INSTALL_ENGINE_ORDER.find((id) => this.engineUsable(id))

    return { engineId: signedIn ?? "workers-ai" }
  }

  /**
   * Adds a bot from a template through `createBot`: gives it the template's skills (reusing a
   * library skill of the same name), the required MCP servers the user has connected, its starter
   * prompts and its routines, created paused. Reports the servers still to connect.
   */
  async installTemplate(input: InstallTemplateInput): Promise<InstallTemplateResult> {
    const { templateId, timezone, avatar } = input

    const builtin = builtinTemplate(templateId)
    const template: BotTemplate | undefined =
      builtin ?? (await publishedTemplate(this.dependencies.env.DB, templateId))?.template

    if (!template) throw new Error("That template is no longer available")

    const chosenAvatar =
      avatar ??
      pickTemplateOrb(
        template.name,
        template.role,
        this.dependencies.usedBotAvatars(),
        template.avatar,
      )

    const created = await this.dependencies.createBot({
      name: template.name,
      role: template.role,
      avatar: chosenAvatar,
    })

    this.dependencies.updateBot({
      botId: created.id,
      starterPrompts: template.starterPrompts,
      ...this.installEngine(template.engineId, created.id),
    })

    const known = new Map(this.dependencies.listSkills().map((skill) => [skill.name, skill.id]))
    const skillsAdded: string[] = []

    for (const doc of templateSkillDocs(template)) {
      const existingId = known.get(doc.name)

      if (isUndefined(existingId)) {
        const saved = this.dependencies.saveSkill(
          { markdown: toSkillMd(doc) },
          `${template.name} template`,
        )

        skillsAdded.push(saved.name)
        this.dependencies.giveSkillToBot(created.id, saved.id)
      } else {
        this.dependencies.giveSkillToBot(created.id, existingId)
      }
    }

    const connected = this.connectedServerNames()
    const servers = templateServers(template.mcpServers, connected)

    const serverIds = Object.entries(this.dependencies.connectorServers()).flatMap(([id, server]) =>
      template.mcpServers.includes(server.name) ? [id] : [],
    )

    if (serverIds.length > 0) this.dependencies.setBotServers({ botId: created.id, serverIds })

    const agent = await getAgentByName(
      this.dependencies.env.BOT_AGENT,
      botAgentName(this.dependencies.userId, created.id),
    )

    for (const routine of template.routines) {
      const saved = await agent.saveRoutine({
        name: routine.name,
        prompt: routine.prompt,
        schedule: routine.schedule,
        timezone: timezone && isTimezone(timezone) ? timezone : routine.timezone,
        checkIn: routine.checkIn,
      })

      await agent.setRoutinePaused({ id: saved.id, paused: true })
    }

    const bot = this.dependencies.getBot(created.id)

    if (!bot) throw new Error("The new bot went missing")

    return {
      bot,
      missingServers: servers.filter((server) => !server.connected),
      skillsAdded,
      routinesAdded: template.routines.length,
    }
  }

  /**
   * Publishes one of the user's bots as a template for everyone on this instance, or updates the
   * earlier publish of that bot. Snapshots role, look, engine, its own skills' text, the directory
   * ids of its MCP servers and its routines; memory, chats, webhooks, keys and tokens stay behind.
   */
  async publishTemplate(input: PublishTemplateInput): Promise<TemplateListing> {
    const publish = input
    const bot = this.dependencies.getBot(publish.botId)

    if (!bot || bot.kind === "vector") throw new Error("No such bot")

    const servers = this.dependencies.connectorServers()

    const serverNames = bot.mcpServerIds.flatMap((id) => {
      const server = servers[id]

      return server ? [server.name] : []
    })

    const skills = SkillRow.array()
      .parse(
        this.dependencies.sql`SELECT * FROM skills
          WHERE id IN (SELECT skill_id FROM bot_skills WHERE bot_id = ${bot.id}) ORDER BY name`,
      )
      .map((row) => ({ name: row.name, description: row.description, body: row.body }))

    const agent = await getAgentByName(
      this.dependencies.env.BOT_AGENT,
      botAgentName(this.dependencies.userId, bot.id),
    )
    const routines = await agent.listRoutines()
    const creator = await creatorName(this.dependencies.env.DB, this.dependencies.userId)

    const saved = await savePublishedTemplate(this.dependencies.env.DB, {
      creatorUserId: this.dependencies.userId,
      sourceBotId: bot.id,
      build: (id) => snapshotTemplate({ id, creator, bot, publish, skills, serverNames, routines }),
    })

    return this.publishedListing(saved, this.connectedServerNames())
  }

  /** The template the user published from this bot, or null. */
  async templateOfBot(input: BotTemplateInput): Promise<TemplateListing | null> {
    const { botId } = input
    const published = await templateOfBot(this.dependencies.env.DB, this.dependencies.userId, botId)

    return published ? this.publishedListing(published, this.connectedServerNames()) : null
  }

  /** Takes a published template out of the gallery. Only its creator can. */
  async unpublishTemplate(input: TemplateIdInput): Promise<void> {
    const { templateId } = input
    const removed = await unpublishTemplate(
      this.dependencies.env.DB,
      templateId,
      this.dependencies.userId,
    )

    if (!removed) throw new Error("Only the person who published a template can unpublish it")
  }
}
