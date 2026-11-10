import type { LoginPrompt } from "@kriyabot/engines/cli-login"
import {
  CommitmentsMessage,
  type Commitment,
  type CommitmentEvent,
  type ChangeCommitmentInput,
} from "@kriyabot/protocol/commitments"
import type { Person } from "@kriyabot/protocol/hub-socket"
import type {
  ApiKeySummary,
  Bot,
  ConnectMcpServerInput,
  CreateBotInput,
  EngineLoginStatus,
  LoginEngineId,
  McpDirectoryEntry,
  McpServerSummary,
  ModelFacts,
  ModelInfo,
  SetApiKeyInput,
  SetBotToolInput,
  SetPersonLimitInput,
  Skill,
  SubscribePushInput,
  UpdateBotInput,
} from "@kriyabot/protocol/hub-socket"
import { SetupChangedMessage } from "@kriyabot/protocol/hub-socket"
import {
  type InboxEntry,
  InboxMessage,
  type InboxThreadState,
  type RestoreInboxThreadInput,
  type UpdateInboxThreadInput,
} from "@kriyabot/protocol/inbox"
import type { CreateRoomInput, Room, UpdateRoomInput } from "@kriyabot/protocol/rooms"
import type { RunnerSummary } from "@kriyabot/protocol/runner"
import { errorMessage } from "@kriyabot/shared/errors"
import { isUndefined } from "@kriyabot/shared/guards"
import type {
  InstallTemplateResult,
  PublishTemplateInput,
  TemplateListing,
} from "@kriyabot/templates/template-schema"
import { useAgent } from "agents/react"
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react"

import { useLatest } from "@/shared/hooks/use-latest"

/** The bots roster, as every signed-in screen sees it. Only `HubProvider` knows it is a UserHub socket. */
export interface HubContextValue {
  state: {
    bots: Bot[] | null
    apiKeys: ApiKeySummary[] | null
    mcpServers: McpServerSummary[] | null
    rooms: Room[] | null
    /** Across all bots: what needs the user, what runs, what finished unseen. */
    inbox: InboxEntry[]
    commitments: Commitment[] | null
    error: string | null
  }
  actions: {
    createBot: (input: CreateBotInput) => Promise<Bot>
    updateBot: (input: UpdateBotInput) => Promise<void>
    deleteBot: (botId: number) => Promise<void>
    draftRole: (input: { name: string; notes: string }) => Promise<string>
    createRoom: (input: CreateRoomInput) => Promise<Room>
    updateRoom: (input: UpdateRoomInput) => Promise<void>
    deleteRoom: (roomId: number) => Promise<void>
    refreshInbox: () => Promise<void>
    changeCommitment: (input: ChangeCommitmentInput) => Promise<Commitment>
    commitmentHistory: (id: string) => Promise<CommitmentEvent[]>
    /** Pins, unpins, snoozes or marks done a chat in the inbox; resolves to its state before. */
    updateInboxThread: (input: UpdateInboxThreadInput) => Promise<InboxThreadState | null>
    /** Puts a chat's inbox state back as it was (Undo). */
    restoreInboxThread: (input: RestoreInboxThreadInput) => Promise<void>
    setApiKey: (input: SetApiKeyInput) => Promise<void>
    removeApiKey: (provider: ApiKeySummary["provider"]) => Promise<void>
    listModels: (engineId: string) => Promise<ModelInfo[]>
    /** models.dev facts for one model on one engine; null when models.dev does not know it. */
    modelFacts: (engineId: string, model: string) => Promise<ModelFacts | null>
    connectMcpServer: (input: ConnectMcpServerInput) => Promise<McpServerSummary>
    disconnectMcpServer: (serverId: string) => Promise<void>
    setBotServers: (botId: number, serverIds: string[]) => Promise<void>
    setBotTool: (input: SetBotToolInput) => Promise<void>
    refresh: () => Promise<void>
    checkSandbox: () => Promise<{ running: boolean; codex: string; claude: string }>
    searchMcpDirectory: (query: string) => Promise<McpDirectoryEntry[]>
    getUserMemory: () => Promise<{ body: string; updatedAt: number | null }>
    setUserMemory: (body: string) => Promise<void>
    listSkills: () => Promise<Skill[]>
    /** Owner and admins: everyone with this month's usage and limits. */
    listPeople: () => Promise<Person[]>
    /** Owner and admins: a person's monthly turn cap, or turning them off. */
    setPersonLimit: (input: SetPersonLimitInput) => Promise<void>
    saveSkill: (markdown: string, id?: number) => Promise<Skill>
    importSkill: (url: string) => Promise<Skill>
    deleteSkill: (id: number) => Promise<void>
    setSkillGlobal: (id: number, global: boolean) => Promise<void>
    setBotSkills: (botId: number, skillIds: number[]) => Promise<void>
    pushPublicKey: () => Promise<string>
    subscribePush: (input: SubscribePushInput) => Promise<void>
    unsubscribePush: (endpoint: string) => Promise<void>
    testPush: () => Promise<{ sent: number; total: number }>
    createRunnerPairing: () => Promise<{ pairToken: string; expiresAt: number }>
    listRunners: () => Promise<RunnerSummary[]>
    deleteRunner: (runnerId: string) => Promise<void>
    startEngineLogin: (engineId: LoginEngineId) => Promise<LoginPrompt>
    engineLoginStatus: (engineId: LoginEngineId) => Promise<EngineLoginStatus>
    submitEngineLogin: (engineId: LoginEngineId, code: string) => Promise<EngineLoginStatus>
    /** The bot gallery: built-in and published templates. */
    listTemplates: () => Promise<TemplateListing[]>
    /** Adds a bot from a template; `timezone` is the browser's, for the template's routines. */
    installTemplate: (templateId: string, timezone?: string) => Promise<InstallTemplateResult>
    publishTemplate: (input: PublishTemplateInput) => Promise<TemplateListing>
    templateOfBot: (botId: number) => Promise<TemplateListing | null>
    unpublishTemplate: (templateId: string) => Promise<void>
  }
}

const HubContext = createContext<HubContextValue | null>(null)

/** One UserHub connection shared by the whole signed-in app. */
export function HubProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [bots, setBots] = useState<Bot[] | null>(null)
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[] | null>(null)
  const [mcpServers, setMcpServers] = useState<McpServerSummary[] | null>(null)
  const [rooms, setRooms] = useState<Room[] | null>(null)
  const [inbox, setInbox] = useState<InboxEntry[]>([])
  const [commitments, setCommitments] = useState<Commitment[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const hub = useAgent({
    agent: "user-hub",
    name: userId,
    // Bots push inbox changes through the hub; nothing polls.
    onMessage: (event: MessageEvent) => {
      try {
        const data: unknown = JSON.parse(String(event.data))
        const message = InboxMessage.safeParse(data)

        if (message.success) setInbox(message.data.items)

        const tracked = CommitmentsMessage.safeParse(data)

        if (tracked.success) setCommitments(tracked.data.items)

        if (SetupChangedMessage.safeParse(data).success) void refreshRef.current()
      } catch {
        // Not JSON: an agents SDK frame this hook does not read.
      }
    },
  })

  const refresh = useCallback(async () => {
    try {
      const [nextBots, nextKeys, nextServers, nextRooms, nextCommitments] = await Promise.all([
        hub.call<Bot[]>("listBots"),
        hub.call<ApiKeySummary[]>("listApiKeys"),
        hub.call<McpServerSummary[]>("listMcpServers"),
        hub.call<Room[]>("listRooms"),
        hub.call<Commitment[]>("listCommitments"),
      ])

      setBots(nextBots)
      setApiKeys(nextKeys)
      setMcpServers(nextServers)
      setRooms(nextRooms)
      setCommitments(nextCommitments)

      setError(null)
    } catch (cause) {
      setError(errorMessage(cause, "Could not load bots"))
    }
  }, [hub])

  // The hub's "setup changed" push calls the latest `refresh`, defined after the socket.
  const refreshRef = useLatest(refresh)

  useEffect(() => {
    void hub.ready.then(refresh)
  }, [hub, refresh])

  const createBot = useCallback(
    async (input: CreateBotInput) => {
      const bot = await hub.call<Bot>("createBot", [input])

      await refresh()

      return bot
    },
    [hub, refresh],
  )

  const updateBot = useCallback(
    async (input: UpdateBotInput) => {
      await hub.call("updateBot", [input])

      await refresh()
    },
    [hub, refresh],
  )

  const deleteBot = useCallback(
    async (botId: number) => {
      await hub.call("deleteBot", [{ botId }])

      await refresh()
    },
    [hub, refresh],
  )

  const setApiKey = useCallback(
    async (input: SetApiKeyInput) => {
      await hub.call("setApiKey", [input])

      await refresh()
    },
    [hub, refresh],
  )

  const removeApiKey = useCallback(
    async (provider: ApiKeySummary["provider"]) => {
      await hub.call("removeApiKey", [{ provider }])

      await refresh()
    },
    [hub, refresh],
  )

  const listModels = useCallback(
    (engineId: string) => hub.call<ModelInfo[]>("listModels", [{ engineId }]),
    [hub],
  )

  const modelFacts = useCallback(
    (engineId: string, model: string) =>
      hub.call<ModelFacts | null>("modelFacts", [{ engineId, model }]),
    [hub],
  )

  const connectMcpServer = useCallback(
    async (input: ConnectMcpServerInput) => {
      const summary = await hub.call<McpServerSummary>("connectMcpServer", [input])

      await refresh()

      return summary
    },
    [hub, refresh],
  )

  const disconnectMcpServer = useCallback(
    async (serverId: string) => {
      await hub.call("disconnectMcpServer", [{ serverId }])

      await refresh()
    },
    [hub, refresh],
  )

  const setBotServers = useCallback(
    async (botId: number, serverIds: string[]) => {
      await hub.call("setBotServers", [{ botId, serverIds }])

      await refresh()
    },
    [hub, refresh],
  )

  const setBotTool = useCallback(
    async (input: SetBotToolInput) => {
      await hub.call("setBotTool", [input])

      await refresh()
    },
    [hub, refresh],
  )

  const checkSandbox = useCallback(
    () => hub.call<{ running: boolean; codex: string; claude: string }>("checkSandbox"),
    [hub],
  )

  const getUserMemory = useCallback(
    () => hub.call<{ body: string; updatedAt: number | null }>("getUserMemory"),
    [hub],
  )

  const setUserMemory = useCallback(
    async (body: string) => {
      await hub.call("setUserMemory", [{ body }])
    },
    [hub],
  )

  const listSkills = useCallback(() => hub.call<Skill[]>("listSkills"), [hub])
  const listPeople = useCallback(() => hub.call<Person[]>("listPeople"), [hub])
  const setPersonLimit = useCallback(
    async (input: SetPersonLimitInput) => {
      await hub.call("setPersonLimit", [input])
    },
    [hub],
  )

  const saveSkill = useCallback(
    (markdown: string, id?: number) =>
      hub.call<Skill>("saveSkill", [{ markdown, ...(isUndefined(id) ? {} : { id }) }]),
    [hub],
  )

  const importSkill = useCallback((url: string) => hub.call<Skill>("importSkill", [{ url }]), [hub])

  const deleteSkill = useCallback(
    async (id: number) => {
      await hub.call("deleteSkill", [{ id }])
      await refresh()
    },
    [hub, refresh],
  )

  const setSkillGlobal = useCallback(
    async (id: number, global: boolean) => {
      await hub.call("setSkillGlobal", [{ id, global }])
    },
    [hub],
  )

  const setBotSkills = useCallback(
    async (botId: number, skillIds: number[]) => {
      await hub.call("setBotSkills", [{ botId, skillIds }])
      await refresh()
    },
    [hub, refresh],
  )

  const pushPublicKey = useCallback(() => hub.call<string>("pushPublicKey"), [hub])

  const subscribePush = useCallback(
    async (input: SubscribePushInput) => {
      await hub.call("subscribePush", [input])
    },
    [hub],
  )

  const unsubscribePush = useCallback(
    async (endpoint: string) => {
      await hub.call("unsubscribePush", [{ endpoint }])
    },
    [hub],
  )

  const testPush = useCallback(() => hub.call<{ sent: number; total: number }>("testPush"), [hub])

  const searchMcpDirectory = useCallback(
    (query: string) => hub.call<McpDirectoryEntry[]>("searchMcpDirectory", [{ query }]),
    [hub],
  )

  const startEngineLogin = useCallback(
    (engineId: LoginEngineId) => hub.call<LoginPrompt>("startEngineLogin", [{ engineId }]),
    [hub],
  )

  const engineLoginStatus = useCallback(
    async (engineId: LoginEngineId) => {
      const status = await hub.call<EngineLoginStatus>("engineLoginStatus", [{ engineId }])

      if (status.state === "done") await refresh()

      return status
    },
    [hub, refresh],
  )

  const submitEngineLogin = useCallback(
    async (engineId: LoginEngineId, code: string) => {
      const status = await hub.call<EngineLoginStatus>("submitEngineLogin", [{ engineId, code }])

      if (status.state === "done") await refresh()

      return status
    },
    [hub, refresh],
  )

  const createRoom = useCallback(
    async (input: CreateRoomInput) => {
      const room = await hub.call<Room>("createRoom", [input])

      await refresh()

      return room
    },
    [hub, refresh],
  )

  const updateRoom = useCallback(
    async (input: UpdateRoomInput) => {
      await hub.call("updateRoom", [input])
      await refresh()
    },
    [hub, refresh],
  )

  const deleteRoom = useCallback(
    async (roomId: number) => {
      await hub.call("deleteRoom", [{ roomId }])
      await refresh()
    },
    [hub, refresh],
  )

  const draftRole = useCallback(
    (input: { name: string; notes: string }) => hub.call<string>("draftRole", [input]),
    [hub],
  )

  const refreshInbox = useCallback(async () => {
    setInbox(await hub.call<InboxEntry[]>("inbox").catch(() => []))
  }, [hub])

  const changeCommitment = useCallback(
    (input: ChangeCommitmentInput) => hub.call<Commitment>("changeCommitment", [input]),
    [hub],
  )

  const commitmentHistory = useCallback(
    (id: string) => hub.call<CommitmentEvent[]>("commitmentHistory", [{ id }]),
    [hub],
  )

  const updateInboxThread = useCallback(
    (input: UpdateInboxThreadInput) =>
      hub.call<InboxThreadState | null>("updateInboxThread", [input]),
    [hub],
  )

  const restoreInboxThread = useCallback(
    async (input: RestoreInboxThreadInput) => {
      await hub.call("restoreInboxThread", [input])
    },
    [hub],
  )

  // The inbox loads once; after that, `inbox` broadcasts keep it current.
  useEffect(() => {
    void hub.ready.then(refreshInbox)
  }, [hub, refreshInbox])

  const createRunnerPairing = useCallback(
    () => hub.call<{ pairToken: string; expiresAt: number }>("createRunnerPairing"),
    [hub],
  )

  const listRunners = useCallback(() => hub.call<RunnerSummary[]>("listRunners"), [hub])

  const deleteRunner = useCallback(
    async (runnerId: string) => {
      await hub.call("deleteRunner", [{ runnerId }])
      await refresh()
    },
    [hub, refresh],
  )

  const listTemplates = useCallback(() => hub.call<TemplateListing[]>("listTemplates"), [hub])

  const installTemplate = useCallback(
    async (templateId: string, timezone?: string) => {
      const result = await hub.call<InstallTemplateResult>("installTemplate", [
        { templateId, ...(isUndefined(timezone) ? {} : { timezone }) },
      ])

      await refresh()

      return result
    },
    [hub, refresh],
  )

  const publishTemplate = useCallback(
    (input: PublishTemplateInput) => hub.call<TemplateListing>("publishTemplate", [input]),
    [hub],
  )

  const templateOfBot = useCallback(
    (botId: number) => hub.call<TemplateListing | null>("templateOfBot", [{ botId }]),
    [hub],
  )

  const unpublishTemplate = useCallback(
    async (templateId: string) => {
      await hub.call("unpublishTemplate", [{ templateId }])
    },
    [hub],
  )

  const value = useMemo<HubContextValue>(
    () => ({
      state: { bots, apiKeys, mcpServers, rooms, inbox, commitments, error },
      actions: {
        createBot,
        updateBot,
        deleteBot,
        draftRole,
        createRoom,
        updateRoom,
        deleteRoom,
        refreshInbox,
        changeCommitment,
        commitmentHistory,
        updateInboxThread,
        restoreInboxThread,
        setApiKey,
        removeApiKey,
        listModels,
        modelFacts,
        connectMcpServer,
        disconnectMcpServer,
        setBotServers,
        setBotTool,
        refresh,
        checkSandbox,
        searchMcpDirectory,
        getUserMemory,
        setUserMemory,
        listSkills,
        listPeople,
        setPersonLimit,
        saveSkill,
        importSkill,
        deleteSkill,
        setSkillGlobal,
        setBotSkills,
        pushPublicKey,
        subscribePush,
        unsubscribePush,
        testPush,
        createRunnerPairing,
        listRunners,
        deleteRunner,
        startEngineLogin,
        engineLoginStatus,
        submitEngineLogin,
        listTemplates,
        installTemplate,
        publishTemplate,
        templateOfBot,
        unpublishTemplate,
      },
    }),
    [
      bots,
      apiKeys,
      mcpServers,
      rooms,
      inbox,
      commitments,
      error,
      createBot,
      updateBot,
      deleteBot,
      draftRole,
      createRoom,
      updateRoom,
      deleteRoom,
      refreshInbox,
      changeCommitment,
      commitmentHistory,
      updateInboxThread,
      restoreInboxThread,
      setApiKey,
      removeApiKey,
      listModels,
      modelFacts,
      connectMcpServer,
      disconnectMcpServer,
      setBotServers,
      setBotTool,
      refresh,
      checkSandbox,
      searchMcpDirectory,
      getUserMemory,
      setUserMemory,
      listSkills,
      listPeople,
      setPersonLimit,
      saveSkill,
      importSkill,
      deleteSkill,
      setSkillGlobal,
      setBotSkills,
      pushPublicKey,
      subscribePush,
      unsubscribePush,
      testPush,
      createRunnerPairing,
      listRunners,
      deleteRunner,
      startEngineLogin,
      engineLoginStatus,
      submitEngineLogin,
      listTemplates,
      installTemplate,
      publishTemplate,
      templateOfBot,
      unpublishTemplate,
    ],
  )

  return <HubContext value={value}>{children}</HubContext>
}

export function useHub(): HubContextValue {
  const value = use(HubContext)

  if (!value) throw new Error("useHub needs a HubProvider above it")

  return value
}
