import type { LoginPrompt } from "@kriyabot/engines/cli-login"
import {
  type Commitment,
  type CommitmentEvent,
  type ChangeCommitmentInput,
} from "@kriyabot/protocol/commitments"
import type {
  ApiKeySummary,
  Bot,
  ConnectMcpServerInput,
  CreateBotInput,
  EngineLoginStatus,
  LoginEngineId,
  McpDirectoryEntry,
  McpServerSummary,
  Person,
  SetApiKeyInput,
  SetBotToolInput,
  SetPersonLimitInput,
  Skill,
  SubscribePushInput,
  UpdateBotInput,
} from "@kriyabot/protocol/hub-socket"
import {
  type InboxThreadState,
  type RestoreInboxThreadInput,
  type UpdateInboxThreadInput,
} from "@kriyabot/protocol/inbox"
import type { CreateRoomInput, Room, UpdateRoomInput } from "@kriyabot/protocol/rooms"
import { isUndefined } from "@kriyabot/shared/guards"
import type {
  InstallTemplateResult,
  PublishTemplateInput,
  TemplateListing,
} from "@kriyabot/templates/template-schema"
import { useQueryClient } from "@tanstack/react-query"
import { useAgent } from "agents/react"
import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useRef } from "react"

import { useLatest } from "@/shared/hooks/use-latest"

import { discardAccountCache } from "./account-cache"
import { hubInvalidations } from "./hub-invalidation"
import { hubKeys } from "./hub-keys"
import { reconcileHubMessage } from "./hub-realtime"

/** Hub commands; successful writes reconcile only their affected query resources. */
export interface HubActions {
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
  updateInboxThread: (input: UpdateInboxThreadInput) => Promise<InboxThreadState | null>
  restoreInboxThread: (input: RestoreInboxThreadInput) => Promise<void>
  setApiKey: (input: SetApiKeyInput) => Promise<void>
  removeApiKey: (provider: ApiKeySummary["provider"]) => Promise<void>
  connectMcpServer: (input: ConnectMcpServerInput) => Promise<McpServerSummary>
  disconnectMcpServer: (serverId: string) => Promise<void>
  setBotServers: (botId: number, serverIds: string[]) => Promise<void>
  setBotTool: (input: SetBotToolInput) => Promise<void>
  refresh: () => Promise<void>
  checkSandbox: () => Promise<{ running: boolean; codex: string; claude: string }>
  searchMcpDirectory: (query: string) => Promise<McpDirectoryEntry[]>
  setUserMemory: (body: string) => Promise<void>
  listPeople: () => Promise<Person[]>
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
  deleteRunner: (runnerId: string) => Promise<void>
  startEngineLogin: (engineId: LoginEngineId) => Promise<LoginPrompt>
  engineLoginStatus: (engineId: LoginEngineId) => Promise<EngineLoginStatus>
  submitEngineLogin: (engineId: LoginEngineId, code: string) => Promise<EngineLoginStatus>
  installTemplate: (templateId: string, timezone?: string) => Promise<InstallTemplateResult>
  publishTemplate: (input: PublishTemplateInput) => Promise<TemplateListing>
  templateOfBot: (botId: number) => Promise<TemplateListing | null>
  unpublishTemplate: (templateId: string) => Promise<void>
}

const HubContext = createContext<{ userId: string; actions: HubActions } | null>(null)

/** Owns one live transport, not server data. Cache observers live at their consumers. */
export function HubProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const queryClient = useQueryClient()

  const active = useRef(true)

  const invalidate = useCallback(
    async (resources: readonly string[]) => {
      await Promise.all(
        resources.map((resource) =>
          queryClient.invalidateQueries({ queryKey: hubKeys.resource(userId, resource) }),
        ),
      )
    },
    [queryClient, userId],
  )

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: hubKeys.account(userId) })
  }, [queryClient, userId])

  const hub = useAgent({
    agent: "user-hub",
    name: userId,
    onOpen: () => {
      // Loader reads can finish before the socket opens; resync that gap as well as reconnects.
      if (active.current) void refresh()
    },
    onMessage: (event: MessageEvent) => {
      if (!active.current) return

      try {
        const data: unknown = JSON.parse(String(event.data))

        reconcileHubMessage(queryClient, userId, data)
      } catch {
        // Ignore non-JSON SDK frames; validated resource frames alone update the cache.
      }
    },
  })

  const hubRef = useLatest(hub)

  useEffect(() => {
    active.current = true

    return () => {
      active.current = false
      discardAccountCache(queryClient, userId)
    }
  }, [queryClient, userId])

  const call = useCallback(
    async <T,>(method: string, args: unknown[] = []): Promise<T> => {
      const transport = hubRef.current

      await transport.ready

      if (!active.current) throw new Error("Sign in again to continue.")

      const result = await transport.call<T>(method, args)

      if (!active.current) throw new Error("Your session changed. Reload to continue.")

      await invalidate(hubInvalidations[method] ?? [])

      return result
    },
    [hubRef, invalidate],
  )

  const actions = useMemo<HubActions>(
    () => ({
      createBot: (input) => call("createBot", [input]),
      updateBot: (input) => call("updateBot", [input]),
      deleteBot: (botId) => call("deleteBot", [{ botId }]),
      draftRole: (input) => call("draftRole", [input]),
      createRoom: (input) => call("createRoom", [input]),
      updateRoom: (input) => call("updateRoom", [input]),
      deleteRoom: (roomId) => call("deleteRoom", [{ roomId }]),
      refreshInbox: () => invalidate(["inbox"]),
      changeCommitment: (input) => call("changeCommitment", [input]),
      commitmentHistory: (id) => call("commitmentHistory", [{ id }]),
      updateInboxThread: (input) => call("updateInboxThread", [input]),
      restoreInboxThread: (input) => call("restoreInboxThread", [input]),
      setApiKey: (input) => call("setApiKey", [input]),
      removeApiKey: (provider) => call("removeApiKey", [{ provider }]),
      connectMcpServer: (input) => call("connectMcpServer", [input]),
      disconnectMcpServer: (serverId) => call("disconnectMcpServer", [{ serverId }]),
      setBotServers: (botId, serverIds) => call("setBotServers", [{ botId, serverIds }]),
      setBotTool: (input) => call("setBotTool", [input]),
      refresh,
      checkSandbox: () => call("checkSandbox"),
      searchMcpDirectory: (query) => call("searchMcpDirectory", [{ query }]),
      setUserMemory: (body) => call("setUserMemory", [{ body }]),
      listPeople: () => call("listPeople"),
      setPersonLimit: (input) => call("setPersonLimit", [input]),
      saveSkill: (markdown, id) =>
        call("saveSkill", [{ markdown, ...(isUndefined(id) ? {} : { id }) }]),
      importSkill: (url) => call("importSkill", [{ url }]),
      deleteSkill: (id) => call("deleteSkill", [{ id }]),
      setSkillGlobal: (id, global) => call("setSkillGlobal", [{ id, global }]),
      setBotSkills: (botId, skillIds) => call("setBotSkills", [{ botId, skillIds }]),
      pushPublicKey: () => call("pushPublicKey"),
      subscribePush: (input) => call("subscribePush", [input]),
      unsubscribePush: (endpoint) => call("unsubscribePush", [{ endpoint }]),
      testPush: () => call("testPush"),
      createRunnerPairing: () => call("createRunnerPairing"),
      deleteRunner: (runnerId) => call("deleteRunner", [{ runnerId }]),
      startEngineLogin: (engineId) => call("startEngineLogin", [{ engineId }]),
      engineLoginStatus: async (engineId) => {
        const status = await call<EngineLoginStatus>("engineLoginStatus", [{ engineId }])

        if (status.state === "done" && active.current)
          await invalidate(["apiKeys", "models", "modelFacts"])

        return status
      },
      submitEngineLogin: async (engineId, code) => {
        const status = await call<EngineLoginStatus>("submitEngineLogin", [{ engineId, code }])

        if (status.state === "done" && active.current)
          await invalidate(["apiKeys", "models", "modelFacts"])

        return status
      },
      installTemplate: (templateId, timezone) =>
        call("installTemplate", [{ templateId, ...(isUndefined(timezone) ? {} : { timezone }) }]),
      publishTemplate: (input) => call("publishTemplate", [input]),
      templateOfBot: (botId) => call("templateOfBot", [{ botId }]),
      unpublishTemplate: (templateId) => call("unpublishTemplate", [{ templateId }]),
    }),
    [call, invalidate, refresh],
  )

  const value = useMemo(() => ({ userId, actions }), [userId, actions])

  return <HubContext value={value}>{children}</HubContext>
}

/** Stable commands and account identity, without subscribing to any server resource. */
export function useHubActions() {
  const context = use(HubContext)

  if (!context) throw new Error("useHubActions needs a HubProvider above it")

  return context
}
