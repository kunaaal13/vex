import { botAgentName } from "@vex/core/auth/access"
import {
  ORB_TAKEN_MESSAGE,
  NO_ORBS_MESSAGE,
  type AvatarSource,
  type BotLook,
  type OrbLook,
  VECTOR_ORB,
  orbIsTaken,
  parseBotLook,
  pickTemplateOrb,
  sameLook,
} from "@vex/core/bots/avatars"
import { cleanRole, rolePrompt } from "@vex/core/bots/role-prompts"
import type {
  CreateBotInput,
  PreviewBotAvatarInput,
  DeleteBotInput,
  DraftRoleInput,
  UpdateBotInput,
} from "@vex/core/bots/schema"
import { type Bot } from "@vex/core/bots/schema"
import { engineCandidates } from "@vex/core/chat/engine-fallback"
import { mcpToolKey } from "@vex/core/connectors/mcp/schema"
import { DEFAULT_ENGINE, engineById, engineDefaultModel } from "@vex/core/engines/catalog"
import type { CustomProviderSummary } from "@vex/core/engines/custom-provider"
import type { GreetingContextInput } from "@vex/core/jev/greeting-schema"
import { GREETING_JEV_ENABLED, type GreetingContext } from "@vex/core/jev/greeting-schema"
import { hasKey, isNonEmptyString, isUndefined } from "@vex/core/utils/guards"
import {
  VECTOR_AVATAR,
  VECTOR_FREE_MODEL,
  VECTOR_NAME,
  VECTOR_STARTERS,
} from "@vex/core/vector/role"
import { usualEngine } from "@vex/core/vector/snapshot"
import { classifyGreetingContext } from "@vex/engines/greeting-context"
import { chooseOrb } from "@vex/engines/orb-choice"
import { generateRole } from "@vex/engines/role-gen"
import { dropBotLinkKeys } from "@vex/server/chat/chat-link-index"
import { BotRow, NEXT_BOT_ID, toBot } from "@vex/server/database/user-hub"
import { deleteBotDeskCards } from "@vex/server/desk/store"
import { claimUtilityAllowance } from "@vex/server/jev/budget-store"
import { JevUtilities } from "@vex/server/jev/utilities"
import { dropBotFromTeams } from "@vex/server/projects/project-store"
import { getAgentByName } from "agents"
import type { Agent } from "agents"

import { dropObsidianBot } from "./obsidian"

/** Capabilities used by the bots workflows; SQL and storage must share the hub database. */
export interface UserHubBotsDependencies {
  storage: DurableObjectStorage
  sql: Agent<Env>["sql"]
  env: Pick<Env, "BOT_AGENT" | "AI" | "AI_GATEWAY_ID"> & { TYPESAFE_API_KEY?: string }
  userId: string
  serverIdsOf: (botId: number) => string[]
  toolsOffOf: (botId: number) => string[]
  skillIdsOf: (botId: number) => number[]
  getApiKey: (provider: "typesafe") => Promise<string | null>
  /** The user's own endpoint, when one is stored: its model is the only default for that engine. */
  customProvider: () => CustomProviderSummary | null
  broadcastDesk: () => void
}

function groupBotValues<Row extends { bot_id: number }, Value>(
  rows: readonly Row[],
  value: (row: Row) => Value,
): Map<number, Value[]> {
  const grouped = new Map<number, Value[]>()

  for (const row of rows) {
    const values = grouped.get(row.bot_id) ?? []

    values.push(value(row))
    grouped.set(row.bot_id, values)
  }

  return grouped
}

/** Owns the user hub’s bots workflows without depending on its transport facade. */
export class UserHubBots {
  constructor(private readonly dependencies: UserHubBotsDependencies) {}

  /**
   * Every user has one Vector, the built-in setup bot. It starts on the engine most of their bots
   * use, else free Workers AI; its role is code (`VECTOR_ROLE`), so the stored one stays empty.
   *
   * `kind` is `'karta'` for every user who existed before the rename and `'vector'` for anyone
   * created after it. Both are the same bot: matching only the new value would insert a second
   * setup bot beside the one a user already has, so the lookup takes either.
   */
  ensureVector(): void {
    const [existing] = this.dependencies.sql<{
      id: number
    }>`SELECT id FROM bots WHERE kind IN ('karta', 'vector')`

    if (existing) {
      this.renameVector(existing.id)

      return
    }

    const usual = usualEngine(this.listBots())
    const engineId = usual?.engineId ?? DEFAULT_ENGINE.id
    const model = usual?.model ?? VECTOR_FREE_MODEL

    this.dependencies.storage.sql.exec(
      `INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at, starter_prompts, kind)
      VALUES (${NEXT_BOT_ID}, ?, '', ?, ?, ?, ?, ?, 'vector')`,
      VECTOR_NAME,
      VECTOR_AVATAR,
      engineId,
      model,
      Date.now(),
      JSON.stringify(VECTOR_STARTERS),
    )
  }

  /**
   * Moves a setup bot created before the rename to its new name, once. Only a bot still called
   * `Karta` is touched: a user who renamed it themselves keeps what they chose.
   */
  private renameVector(botId: number): void {
    this.dependencies.sql`UPDATE bots SET name = ${VECTOR_NAME}
      WHERE id = ${botId} AND name = 'Karta' AND kind = 'karta'`
  }

  assignLegacyOrbs(): void {
    this.dependencies.storage.transactionSync(() => {
      this.dependencies.sql`DELETE FROM bot_legacy_orbs WHERE NOT EXISTS (
        SELECT 1 FROM bots WHERE bots.id = bot_legacy_orbs.bot_id AND bots.avatar = bot_legacy_orbs.source
      )`

      const rows = this.dependencies.sql<{
        id: number
        name: string
        role: string
        avatar: string
        kind: string
        assigned: string | null
      }>`
        SELECT bots.id, bots.name, bots.role, bots.avatar, bots.kind, bot_legacy_orbs.avatar AS assigned
        FROM bots LEFT JOIN bot_legacy_orbs ON bot_legacy_orbs.bot_id = bots.id ORDER BY bots.id`

      const taken: BotLook[] = rows.flatMap((row) => {
        if (row.kind === "vector" || row.kind === "karta") return [VECTOR_ORB]

        if (row.assigned) return [parseBotLook(row.assigned)]

        const look = parseBotLook(row.avatar)

        return "kind" in look ? [look] : []
      })

      for (const row of rows) {
        if (row.kind === "vector" || row.kind === "karta" || row.assigned) continue

        const look = parseBotLook(row.avatar)

        if ("kind" in look) continue

        let avatar: OrbLook

        try {
          avatar = pickTemplateOrb(row.name, row.role, taken, look)
        } catch (cause) {
          if (hasKey(cause, "message") && cause.message === NO_ORBS_MESSAGE) {
            console.warn("No unique orb remains for a legacy bot")
            continue
          }

          throw cause
        }

        this.dependencies
          .sql`INSERT INTO bot_legacy_orbs (bot_id, avatar, source) VALUES (${row.id}, ${JSON.stringify(avatar)}, ${row.avatar})`
        taken.push(avatar)
      }
    })
  }

  private botFromRow(row: BotRow): Bot {
    const bot = toBot(
      row,
      this.dependencies.serverIdsOf(row.id),
      this.dependencies.toolsOffOf(row.id),
      this.dependencies.skillIdsOf(row.id),
    )

    const [assigned] = this.dependencies.sql<{
      avatar: string
    }>`SELECT avatar FROM bot_legacy_orbs WHERE bot_id = ${row.id} AND source = ${row.avatar}`

    return assigned && bot.kind !== "vector"
      ? { ...bot, avatar: parseBotLook(assigned.avatar) }
      : bot
  }

  usedBotAvatars(excludeBotId?: number): BotLook[] {
    return this.dependencies.sql<{
      id: number
      avatar: string
      kind: string
    }>`SELECT bots.id, COALESCE(bot_legacy_orbs.avatar, bots.avatar) AS avatar, bots.kind
       FROM bots LEFT JOIN bot_legacy_orbs ON bot_legacy_orbs.bot_id = bots.id AND bot_legacy_orbs.source = bots.avatar`.flatMap(
      (row) =>
        row.id === excludeBotId
          ? []
          : [row.kind === "vector" || row.kind === "karta" ? VECTOR_ORB : parseBotLook(row.avatar)],
    )
  }

  private jevUtilities(): JevUtilities {
    const secret = hasKey(this.dependencies.env, "TYPESAFE_API_KEY")
      ? this.dependencies.env.TYPESAFE_API_KEY
      : null

    return new JevUtilities({
      platformKey: isNonEmptyString(secret) ? secret : null,
      greetingEnabled: GREETING_JEV_ENABLED,
      openUserKey: () => this.dependencies.getApiKey("typesafe"),
      claimAllowance: (utility) => claimUtilityAllowance(this.dependencies.storage, utility),
      classifyGreeting: classifyGreetingContext,
      chooseOrb,
      usedAvatars: () => this.usedBotAvatars(),
      log: (line) => console.warn(line),
    })
  }

  async greetingContext(input: GreetingContextInput): Promise<GreetingContext | null> {
    const { text } = input

    return this.jevUtilities().classifyGreeting(text)
  }

  async previewBotAvatar(input: PreviewBotAvatarInput): Promise<{
    avatar: OrbLook
    source: AvatarSource
  }> {
    const parsed = input

    return this.jevUtilities().previewAvatar(parsed)
  }

  async createBot(input: CreateBotInput, runnerId: string | null = null): Promise<Bot> {
    const { name, role, model, avatar } = input
    const engine = runnerId && input.computer ? engineById(input.computer.engineId) : DEFAULT_ENGINE

    if (!engine) throw new Error("Choose an engine supported by this computer.")

    if (avatar && "kind" in avatar && avatar.preset === "vector") {
      throw new Error("That orb is reserved for Vector")
    }

    let selected = avatar

    if (!selected) {
      // A bot created without a submitted face (Vector's path) gets the same AI pick a preview
      // does, on a short budget so the insert never blocks on a slow Jev call. The local
      // fallback already lives inside previewBotAvatar for failures and no-fit answers.
      const preview = await this.previewBotAvatar({
        name,
        role,
        budgetMs: 2000,
      })

      selected = preview.avatar
    }

    // Read the roster only after the await: another turn can add a bot while Jev is answering.
    // A list taken before that wait is stale and would let two bots claim the same face.
    const taken = this.usedBotAvatars()

    if (orbIsTaken(selected, taken)) {
      if (avatar) throw new Error(ORB_TAKEN_MESSAGE)

      selected = pickTemplateOrb(name, role, taken, selected)
    }

    const look = JSON.stringify(selected)

    const [row] = BotRow.array().parse(
      this.dependencies.storage.sql
        .exec(
          `INSERT INTO bots (id, name, role, avatar, engine_id, model, runner_id, created_at)
          VALUES (${NEXT_BOT_ID}, ?, ?, ?, ?, ?, ?, ?)
          RETURNING *`,
          name,
          role,
          look,
          engine.id,
          model ?? engine.defaultModel,
          runnerId,
          Date.now(),
        )
        .toArray(),
    )

    if (!row) throw new Error("Bot insert returned no row")

    // Starting the BotAgent runs its migrations and creates thread #1.
    await getAgentByName(
      this.dependencies.env.BOT_AGENT,
      botAgentName(this.dependencies.userId, row.id),
    )

    return toBot(row)
  }

  /** Drafts a bot's role from the user's rough notes ("Write with AI"), on Workers AI. */
  async draftRole(input: DraftRoleInput): Promise<string> {
    const { name, notes } = input

    const raw = await generateRole(
      { ai: this.dependencies.env.AI, gatewayId: this.dependencies.env.AI_GATEWAY_ID },
      rolePrompt({ name, notes }),
    )

    const role = cleanRole(raw)

    if (!role) throw new Error("The draft came back empty. Try again, or add a few notes first.")

    return role
  }

  listBots(): Bot[] {
    const rows = BotRow.array().parse(this.dependencies.sql`SELECT * FROM bots ORDER BY created_at`)

    if (!rows.length) return []

    const servers = groupBotValues(
      this.dependencies.sql<{ bot_id: number; server_id: string }>`
        SELECT bot_id, server_id FROM bot_mcp_servers ORDER BY bot_id, server_id`,
      (row) => row.server_id,
    )
    const tools = groupBotValues(
      this.dependencies.sql<{ bot_id: number; server_id: string; tool_name: string }>`
        SELECT bot_id, server_id, tool_name FROM bot_mcp_tools_off ORDER BY bot_id, server_id, tool_name`,
      (row) => mcpToolKey(row.server_id, row.tool_name),
    )
    const skills = groupBotValues(
      this.dependencies.sql<{ bot_id: number; skill_id: number }>`
        SELECT bot_id, skill_id FROM bot_skills ORDER BY bot_id, skill_id`,
      (row) => row.skill_id,
    )
    const assigned = new Map(
      this.dependencies.sql<{ bot_id: number; avatar: string; source: string }>`
        SELECT bot_id, avatar, source FROM bot_legacy_orbs`.map((row) => [row.bot_id, row]),
    )

    return rows.map((row) => {
      const bot = toBot(row, servers.get(row.id), tools.get(row.id), skills.get(row.id))
      const orb = assigned.get(row.id)

      if (orb && orb.source === row.avatar && bot.kind !== "vector") {
        bot.avatar = parseBotLook(orb.avatar)
      }

      return bot
    })
  }

  /** Patches a bot. Switching engine without a model resets the model to that engine's default. */
  updateBot(input: UpdateBotInput): Bot {
    const patch = input
    const current = this.getBot(patch.botId)

    if (!current) throw new Error("No such bot")

    if (patch.avatar && current.kind === "vector") throw new Error("Vector's orb cannot be changed")

    if (patch.avatar && "kind" in patch.avatar && patch.avatar.preset === "vector") {
      throw new Error("That orb is reserved for Vector")
    }

    if (patch.avatar && !sameLook(current.avatar, patch.avatar)) {
      if (orbIsTaken(patch.avatar, this.usedBotAvatars(patch.botId))) {
        throw new Error(ORB_TAKEN_MESSAGE)
      }
    }

    const expected = patch.expectedProfile

    if (
      expected &&
      ((!isUndefined(patch.name) && current.name !== expected.name) ||
        (!isUndefined(patch.role) && current.role !== expected.role) ||
        (!isUndefined(patch.avatar) && !sameLook(current.avatar, expected.avatar)))
    ) {
      throw new Error("The profile changed since you started editing. Load the latest profile.")
    }

    const engine = patch.engineId ? engineById(patch.engineId) : undefined

    if (patch.engineId && !engine) throw new Error(`Unknown engine: ${patch.engineId}`)

    const model =
      patch.model ??
      (engine && engine.id !== current.engineId
        ? engineDefaultModel(engine, this.dependencies.customProvider()?.model ?? null)
        : current.model)

    // The custom endpoint's model is the user's own, so there is nothing to fall back to.
    if (!model.trim()) throw new Error("Set up your custom endpoint in Settings first")

    // A background model belongs to its engine: switching engine drops it unless one is given.
    const switched = engine !== undefined && engine.id !== current.engineId
    const keptBackground = switched ? null : current.backgroundModel

    const backgroundModel = isUndefined(patch.backgroundModel)
      ? keptBackground
      : patch.backgroundModel

    const backgroundMcp = patch.backgroundMcp ?? current.backgroundMcp

    const unknownFallback = patch.fallbacks?.find((choice) => !engineById(choice.engineId))

    if (unknownFallback) throw new Error(`Unknown engine: ${unknownFallback.engineId}`)

    // The main engine and model are always tried first, so a fallback naming them is dropped.
    const main = { engineId: engine?.id ?? current.engineId, model }
    const fallbacks = engineCandidates(main, patch.fallbacks ?? current.fallbacks).slice(1)

    // Vector keeps its name and look; its role lives in code. It has its own sidebar row, so the
    // roster controls (pin, hide, mute, pause, section) stay off for it.
    const fixed = current.kind === "vector"
    const changedAvatar =
      patch.avatar && !sameLook(current.avatar, patch.avatar) ? patch.avatar : undefined

    this.dependencies.storage.transactionSync(() => {
      if (changedAvatar)
        this.dependencies.sql`DELETE FROM bot_legacy_orbs WHERE bot_id = ${patch.botId}`

      this.dependencies.sql`UPDATE bots SET
      name = ${fixed ? current.name : (patch.name ?? current.name)},
      role = ${fixed ? current.role : (patch.role ?? current.role)},
      avatar = COALESCE(${changedAvatar ? JSON.stringify(changedAvatar) : null}, avatar),
      engine_id = ${engine?.id ?? current.engineId},
      model = ${model},
      runner_id = ${isUndefined(patch.runnerId) ? current.runnerId : patch.runnerId},
      runs_only = ${(patch.runsOnly ?? current.runsOnly) ? 1 : 0},
      background_model = ${backgroundModel},
      background_mcp = ${backgroundMcp ? 1 : 0},
      fallbacks = ${JSON.stringify(fallbacks)},
      starter_prompts = ${JSON.stringify(patch.starterPrompts ?? current.starterPrompts)},
      pinned = ${!fixed && (patch.pinned ?? current.pinned) ? 1 : 0},
      hidden = ${!fixed && (patch.hidden ?? current.hidden) ? 1 : 0},
      muted = ${!fixed && (patch.muted ?? current.muted) ? 1 : 0},
      paused = ${!fixed && (patch.paused ?? current.paused) ? 1 : 0},
      section = ${fixed || patch.section === null ? null : (patch.section ?? current.section)}
      WHERE id = ${patch.botId}`
    })

    const updated = this.getBot(patch.botId)

    if (!updated) throw new Error("No such bot")

    return updated
  }

  async deleteBot(input: DeleteBotInput): Promise<void> {
    const { botId } = input

    if (this.getBot(botId)?.kind === "vector") throw new Error("Vector cannot be deleted")

    const bot = await getAgentByName(
      this.dependencies.env.BOT_AGENT,
      botAgentName(this.dependencies.userId, botId),
    )

    await bot.destroy()

    this.dependencies.sql`DELETE FROM bot_mcp_servers WHERE bot_id = ${botId}`
    this.dependencies.sql`DELETE FROM bot_mcp_tools_off WHERE bot_id = ${botId}`
    this.dependencies.sql`DELETE FROM bot_skills WHERE bot_id = ${botId}`
    this.dependencies.sql`DELETE FROM bot_browser_sites WHERE bot_id = ${botId}`
    this.dependencies.sql`DELETE FROM room_members WHERE bot_id = ${botId}`
    this.dependencies.sql`DELETE FROM inbox_threads WHERE bot_id = ${botId}`
    this.dependencies.sql`DELETE FROM bot_legacy_orbs WHERE bot_id = ${botId}`
    this.dependencies.storage.transactionSync(() => {
      dropObsidianBot(this.dependencies.storage, botId)
      this.dependencies.sql`DELETE FROM bots WHERE id = ${botId}`
    })

    dropBotFromTeams(this.dependencies.storage, botId)
    dropBotLinkKeys(this.dependencies.storage, botId)
    deleteBotDeskCards(this.dependencies.storage, botId)
    this.dependencies.broadcastDesk()
  }

  /**
   * Whether this user has the bot, over DO RPC. The Worker asks before reaching a BotAgent by
   * name, so an unknown or deleted bot id never wakes an empty object that writes storage.
   */
  hasBot(input: number): boolean {
    const botId = input

    return this.dependencies.sql<{ id: number }>`SELECT id FROM bots WHERE id = ${botId}`.length > 0
  }

  /** For the bot's own BotAgent over DO RPC; browsers use `listBots`. */
  getBot(botId: number): Bot | null {
    const [row] = BotRow.array().parse(
      this.dependencies.sql`SELECT * FROM bots WHERE id = ${botId}`,
    )

    return row ? this.botFromRow(row) : null
  }
}
