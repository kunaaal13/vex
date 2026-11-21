import { botAgentName, parseBotAgentName } from "@vex/core/auth/access"
import { CUSTOM_ENGINE_ID, ENGINES } from "@vex/core/engines/catalog"
import type { InstallTemplateInput } from "@vex/core/templates/template-schema"
import { VECTOR_CHECK_IN } from "@vex/core/vector/role"
import type { BotDiagnostics, Setup } from "@vex/core/vector/snapshot"
import { roleOf } from "@vex/server/auth/accounts"
import { sendWorkosInvite } from "@vex/server/auth/workos"
import { routineRuns } from "@vex/server/routines/routine-store"
import { listPeople } from "@vex/server/usage/monthly-turns"
import type { VectorDeps } from "@vex/server/vector/run"
import { getAgentByName } from "agents"

import { listRoutines, saveRoutine } from "./automation/routines"
import { CHECK_IN_KEY, TIMEZONE_KEY } from "./constants"
import type { BotHost } from "./host"
import { dispatchAfterPreparation } from "./tools/tool-outcome"

/** Vector, the setup bot: its diagnostics, weekly check-in and the setup tools' dependencies. */

/**
 * Facts for diagnosing this bot (DO RPC for Vector's `bot_diagnose`): each routine with its last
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
 * Vector's weekly check-in, created once on its first message with a timezone (so it runs on the
 * user's clock). Concurrent sends share the attempt; the durable flag keeps it from coming back.
 */
export function ensureVectorCheckIn(host: BotHost, timezone: string): Promise<void> {
  return (host.state.vectorCheckInPending ??= createVectorCheckIn(host, timezone).finally(() => {
    host.state.vectorCheckInPending = undefined
  }))
}

async function createVectorCheckIn(host: BotHost, timezone: string): Promise<void> {
  const created = await host.storage.get<boolean>(CHECK_IN_KEY)

  if (created) return

  // Keep the flag from before the rename, including when the user deleted the routine.
  const createdBeforeRename = await host.storage.get<boolean>("karta-check-in")

  if (createdBeforeRename) return

  const owner = parseBotAgentName(host.name)
  const hub = owner ? await getAgentByName(host.env.USER_HUB, owner.userId) : null
  const bot = owner && hub ? await hub.getBot(owner.botId) : null

  if (bot?.kind !== "vector") return

  await host.storage.put(CHECK_IN_KEY, true)
  await saveRoutine(host, {
    name: VECTOR_CHECK_IN.name,
    prompt: VECTOR_CHECK_IN.prompt,
    schedule: VECTOR_CHECK_IN.schedule,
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

/** Vector's view of the user's setup: bots (not Vector), their routines, rooms, skills, services. */
export async function vectorSetup(host: BotHost, userId: string): Promise<Setup> {
  const hub = await getAgentByName(host.env.USER_HUB, userId)
  const bots = (await hub.listBots()).filter((bot) => bot.kind === "bot")

  const routines = await Promise.all(
    bots.map(async (bot) => {
      const agent = await getAgentByName(host.env.BOT_AGENT, botAgentName(userId, bot.id))

      return [bot.id, await agent.listRoutines(), await agent.listThreads()] as const
    }),
  )

  const keys = new Set((await hub.listApiKeys()).map((key) => key.provider))
  const custom = await hub.customProvider()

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
    // CLI engines need a sign-in Vector cannot see; key engines are ready once a key is added.
    enginesReady: ENGINES.flatMap((engine) =>
      (
        engine.keyProvider === null
          ? engine.protocol !== "acp"
          : engine.keyProvider === CUSTOM_ENGINE_ID
            ? custom !== null
            : keys.has(engine.keyProvider)
      )
        ? [engine.id]
        : [],
    ),
    timezone: stored ?? fromRoutines,
  }
}

/** What Vector's tools reach: the user's UserHub, and each bot's BotAgent. */
export function vectorDeps(host: BotHost, userId: string, signal: AbortSignal): VectorDeps {
  const hub = () => getAgentByName(host.env.USER_HUB, userId)
  const withHub = <Result>(start: (ready: Awaited<ReturnType<typeof hub>>) => Promise<Result>) =>
    dispatchAfterPreparation(signal, hub, start)
  const mutateBot = async <Result>(start: () => Promise<Result>): Promise<Result> => {
    signal.throwIfAborted()

    return start()
  }

  return {
    setup: () => vectorSetup(host, userId),
    customModel: async () => (await (await hub()).customProvider())?.model ?? null,
    createBot: (input) => withHub((ready) => ready.createBot(input)),
    updateBot: (input) => withHub((ready) => ready.updateBot(input)),
    setBotSkills: (botId, skillIds) => withHub((ready) => ready.setBotSkills({ botId, skillIds })),
    setBotServers: (botId, serverIds) =>
      withHub((ready) => ready.setBotServers({ botId, serverIds })),
    saveSkill: (markdown) => withHub((ready) => ready.saveSkill({ markdown })),
    setSkillGlobal: (id, global) => withHub((ready) => ready.setSkillGlobal({ id, global })),
    deleteBot: (botId) => withHub((ready) => ready.deleteBot({ botId })),
    bot: async (botId) => {
      signal.throwIfAborted()
      const agent = await getAgentByName(host.env.BOT_AGENT, botAgentName(userId, botId))

      return {
        saveRoutine: (input) => mutateBot(() => agent.saveRoutine(input)),
        setRoutinePaused: async (id, paused) => {
          await mutateBot(() => agent.setRoutinePaused({ id, paused }))
        },
        runRoutine: async (id) => {
          await mutateBot(() => agent.runRoutineNow({ id }))
        },
        deleteRoutine: (id) => mutateBot(() => agent.deleteRoutine({ id })),
        listChats: () => agent.listThreads(),
        staleChats: (before) => agent.staleChats(before),
        archiveChat: (id) => mutateBot(() => agent.archiveThread({ threadId: id })),
        readChat: (chatId, limit) => agent.chatTranscript(chatId, limit),
      }
    },
    connectService: async (input) => {
      const server = await withHub((ready) => ready.connectMcpServer(input))

      return { authUrl: server.authUrl }
    },
    disconnectService: (serverId) => withHub((ready) => ready.disconnectMcpServer({ serverId })),
    templates: async () => (await hub()).listTemplates(),
    installTemplate: async (templateId, timezone) => {
      const install: InstallTemplateInput = { templateId }

      if (timezone) install.timezone = timezone

      return withHub((ready) => ready.installTemplate(install))
    },
    createRoom: async (input) => {
      await withHub((ready) => ready.createRoom(input))
    },
    updateRoom: async (input) => {
      await withHub((ready) => ready.updateRoom(input))
    },
    deleteRoom: (roomId) => withHub((ready) => ready.deleteRoom({ roomId })),
    diagnostics: async (botId) =>
      (await getAgentByName(host.env.BOT_AGENT, botAgentName(userId, botId))).diagnostics(),
    selfId: userId,
    people: async () => {
      await requireAdminFor(host, userId)

      return listPeople(host.env.DB, Date.now(), host.env)
    },
    invite: async (email) => {
      const sent = await sendWorkosInvite(host.env, userId, email, { signal })

      if (!sent) throw new Error("Only the owner or an admin can invite")

      return email
    },
    setLimit: (personId, patch) =>
      withHub((ready) => ready.setPersonLimit({ userId: personId, ...patch })),
    runners: async () =>
      (await (await hub()).listRunners()).map((runner) => ({
        id: runner.id,
        name: runner.name,
        online: runner.online,
        outdated: runner.outdated,
      })),
  }
}
