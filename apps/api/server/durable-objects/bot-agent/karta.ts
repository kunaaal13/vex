import { botAgentName, parseBotAgentName } from "@kriyabot/auth/access"
import { createInvite, roleOf } from "@kriyabot/auth/invites"
import { listPeople, setLimit } from "@kriyabot/auth/usage"
import { ENGINES } from "@kriyabot/engines/catalog"
import { KARTA_CHECK_IN } from "@kriyabot/karta/role"
import type { KartaDeps } from "@kriyabot/karta/run"
import type { BotDiagnostics, Setup } from "@kriyabot/karta/snapshot"
import { routineRuns } from "@kriyabot/routines/routine-store"
import type { InstallTemplateInput } from "@kriyabot/templates/template-schema"
import { getAgentByName } from "agents"

import { CHECK_IN_KEY, TIMEZONE_KEY } from "./constants"
import type { BotHost } from "./host"
import { listRoutines, saveRoutine } from "./routines"

/** Karta, the setup bot: its diagnostics, weekly check-in and the setup tools' dependencies. */

/**
 * Facts for diagnosing this bot (DO RPC for Karta's `bot_diagnose`): each routine with its last
 * runs, the latest errors in its chats, and usage limits still in force.
 */
export function diagnostics(host: BotHost): BotDiagnostics {
  const now = Date.now()

  const errors = host.sql<{ at: number; title: string | null; message: string | null }>`
    SELECT e.at AS at, t.title AS title, json_extract(e.payload, '$.message') AS message
    FROM events e JOIN threads t ON t.id = e.thread_id
    WHERE e.type = 'error' ORDER BY e.seq DESC LIMIT 5`

  const limits = host.sql<{ title: string | null; engine: string; resets_at: number }>`
    SELECT t.title AS title, u.engine AS engine, u.resets_at AS resets_at
    FROM usage_limits u JOIN threads t ON t.id = u.thread_id
    WHERE u.resets_at > ${now}`

  return {
    // Fresh objects from the store: give each its newest five runs in place.
    routines: listRoutines(host).map((routine) =>
      Object.assign(routine, { runs: routineRuns(host.storage, routine.id).slice(0, 5) }),
    ),
    errors: errors.map((row) => ({
      at: row.at,
      chat: row.title ?? "New chat",
      message: row.message ?? "unknown error",
    })),
    limits: limits.map((row) => ({
      chat: row.title ?? "New chat",
      engine: row.engine,
      resetsAt: row.resets_at,
    })),
  }
}

/**
 * Karta's weekly check-in, created once on its first message with a timezone (so it runs on the
 * user's clock). Other bots skip it. The flag keeps a deleted check-in from coming back.
 */
export async function ensureKartaCheckIn(host: BotHost, timezone: string): Promise<void> {
  if (await host.storage.get<boolean>(CHECK_IN_KEY)) return

  const owner = parseBotAgentName(host.name)
  const hub = owner ? await getAgentByName(host.env.USER_HUB, owner.userId) : null
  const bot = owner && hub ? await hub.getBot(owner.botId) : null

  if (bot?.kind !== "karta") return

  await host.storage.put(CHECK_IN_KEY, true)
  await saveRoutine(host, {
    name: KARTA_CHECK_IN.name,
    prompt: KARTA_CHECK_IN.prompt,
    schedule: KARTA_CHECK_IN.schedule,
    timezone,
    checkIn: true,
  })
}

/** Throws unless `userId` is the owner or an admin (checked again on every people call). */
export async function requireAdminFor(host: BotHost, userId: string): Promise<void> {
  const role = await roleOf(host.env.DB, userId)

  if (role !== "owner" && role !== "admin")
    throw new Error("Only the owner or an admin can do that")
}

/** Karta's view of the user's setup: bots (not Karta), their routines, rooms, skills, services. */
export async function kartaSetup(host: BotHost, userId: string): Promise<Setup> {
  const hub = await getAgentByName(host.env.USER_HUB, userId)
  const bots = (await hub.listBots()).filter((bot) => bot.kind === "bot")

  const routines = await Promise.all(
    bots.map(async (bot) => {
      const agent = await getAgentByName(host.env.BOT_AGENT, botAgentName(userId, bot.id))

      return [bot.id, await agent.listRoutines(), await agent.listThreads()] as const
    }),
  )

  const keys = new Set((await hub.listApiKeys()).map((key) => key.provider))

  const stored = await host.storage.get<string>(TIMEZONE_KEY)
  const fromRoutines = routines.flatMap(([, list]) => list).at(0)?.timezone ?? null

  const lastActive = new Map(
    routines.map(([id, , threads]) => [id, Math.max(0, ...threads.map((t) => t.lastAt)) || null]),
  )

  return {
    bots,
    routines: new Map(routines.map(([id, list]) => [id, list])),
    lastActive,
    rooms: await hub.listRooms(),
    skills: await hub.listSkills(),
    services: (await hub.listMcpServers()).map((server) => ({
      id: server.id,
      name: server.name,
      state: server.state,
    })),
    // CLI engines need a sign-in Karta cannot see; key engines are ready once a key is added.
    enginesReady: ENGINES.flatMap((engine) =>
      (engine.keyProvider ? keys.has(engine.keyProvider) : engine.protocol !== "acp")
        ? [engine.id]
        : [],
    ),
    timezone: stored ?? fromRoutines,
  }
}

/** What Karta's tools reach: the user's UserHub, and each bot's BotAgent. */
export function kartaDeps(host: BotHost, userId: string): KartaDeps {
  const hub = () => getAgentByName(host.env.USER_HUB, userId)

  return {
    setup: () => kartaSetup(host, userId),
    createBot: async (input) => (await hub()).createBot(input),
    updateBot: async (input) => (await hub()).updateBot(input),
    setBotSkills: async (botId, skillIds) => {
      await (await hub()).setBotSkills({ botId, skillIds })
    },
    setBotServers: async (botId, serverIds) => {
      await (await hub()).setBotServers({ botId, serverIds })
    },
    saveSkill: async (markdown) => (await hub()).saveSkill({ markdown }),
    setSkillGlobal: async (id, global) => {
      await (await hub()).setSkillGlobal({ id, global })
    },
    deleteBot: async (botId) => {
      await (await hub()).deleteBot({ botId })
    },
    bot: async (botId) => {
      const agent = await getAgentByName(host.env.BOT_AGENT, botAgentName(userId, botId))

      return {
        saveRoutine: (input) => agent.saveRoutine(input),
        setRoutinePaused: async (id, paused) => {
          await agent.setRoutinePaused({ id, paused })
        },
        runRoutine: async (id) => {
          await agent.runRoutineNow({ id })
        },
        deleteRoutine: async (id) => {
          await agent.deleteRoutine({ id })
        },
        listChats: () => agent.listThreads(),
        staleChats: (before) => agent.staleChats(before),
        archiveChat: async (id) => {
          await agent.archiveThread({ threadId: id })
        },
        readChat: (chatId, limit) => agent.chatTranscript(chatId, limit),
      }
    },
    connectService: async (input) => {
      const server = await (await hub()).connectMcpServer(input)

      return { authUrl: server.authUrl }
    },
    disconnectService: async (serverId) => {
      await (await hub()).disconnectMcpServer({ serverId })
    },
    templates: async () => (await hub()).listTemplates(),
    installTemplate: async (templateId, timezone) => {
      const install: InstallTemplateInput = { templateId }

      if (timezone) install.timezone = timezone

      return (await hub()).installTemplate(install)
    },
    createRoom: async (input) => {
      await (await hub()).createRoom(input)
    },
    updateRoom: async (input) => {
      await (await hub()).updateRoom(input)
    },
    deleteRoom: async (roomId) => {
      await (await hub()).deleteRoom({ roomId })
    },
    diagnostics: async (botId) =>
      (await getAgentByName(host.env.BOT_AGENT, botAgentName(userId, botId))).diagnostics(),
    selfId: userId,
    people: async () => {
      await requireAdminFor(host, userId)

      return listPeople(host.env.DB, Date.now())
    },
    createInvite: async (email) => {
      const invite: Parameters<typeof createInvite>[1] = { createdBy: userId }

      if (email) invite.email = email

      const code = await createInvite(host.env.DB, invite)

      if (!code) throw new Error("Only the owner or an admin can invite")

      return `${host.env.BETTER_AUTH_URL}/sign-up?invite=${code}`
    },
    setLimit: async (personId, patch) => {
      await requireAdminFor(host, userId)
      await setLimit(host.env.DB, personId, patch)
    },
    runners: async () =>
      (await (await hub()).listRunners()).map((runner) => ({
        id: runner.id,
        name: runner.name,
        online: runner.online,
        outdated: runner.outdated,
      })),
  }
}
