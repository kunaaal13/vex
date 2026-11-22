import { useQueryClient } from "@tanstack/react-query"
import type { AvatarSource, OrbLook } from "@vex/core/bots/avatars"
import type {
  Bot,
  CreateBotInput,
  PreviewBotAvatarInput,
  UpdateBotInput,
} from "@vex/core/bots/schema"
import {
  type ChangeCommitmentInput,
  type CheckCommitmentNowInput,
  type Commitment,
  type SetCommitmentChecksInput,
  type EditCommitmentInput,
  type SnoozeCommitmentInput,
} from "@vex/core/commitments/schema"
import type {
  ConnectMcpServerInput,
  McpServerSummary,
  SetBotToolInput,
} from "@vex/core/connectors/mcp/schema"
import type { ActOnDeskCardInput, UpdateDeskCardInput } from "@vex/core/desk/schema"
import type { LoginPrompt } from "@vex/core/engines/cli-login"
import type { CustomProviderInput } from "@vex/core/engines/custom-provider"
import type { EngineLoginStatus, LoginEngineId } from "@vex/core/engines/login-schema"
import {
  type InboxThreadState,
  type RestoreInboxThreadInput,
  type UpdateInboxThreadInput,
} from "@vex/core/inbox/schema"
import type { GreetingContext, GreetingContextInput } from "@vex/core/jev/greeting-schema"
import type { MemoryRevision, RestoreMemoryInput } from "@vex/core/memory/history-schema"
import type { NotificationSettings } from "@vex/core/notify/schema"
import type { PluginRow } from "@vex/core/plugins/schema"
import type {
  CreateProjectInput,
  Project,
  ProjectSettingsInput,
  ProjectTeamInput,
  StartProjectChatInput,
  UpdateProjectInput,
} from "@vex/core/projects/schema"
import type {
  AddStandingPermissionInput,
  DeleteStandingPermissionInput,
  StandingPermission,
  UpdateStandingPermissionInput,
} from "@vex/core/protocol/permissions"
import type { CreateRoomInput, Room, UpdateRoomInput } from "@vex/core/rooms/schema"
import type {
  Skill,
  SkillPreview,
  InstallSkillsInput,
  SaveSkillInput,
} from "@vex/core/skills/schema"
import type {
  InstallTemplateInput,
  InstallTemplateResult,
  PublishTemplateInput,
  TemplateListing,
} from "@vex/core/templates/template-schema"
import type { SetPersonLimitInput } from "@vex/core/usage/schema"
import { isUndefined } from "@vex/core/utils/guards"
import type { ApiKeySummary, SetApiKeyInput } from "@vex/core/vault/key-schema"
import { useAgent } from "agents/react"
import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useRef } from "react"

import { useLatest } from "@/shared/hooks/use-latest"
import { agentSocketTarget, desktopBridge } from "@/shared/lib/desktop"
import { showNotification } from "@/shared/lib/notifications"
import { refreshWebNotifications } from "@/shared/lib/web-notifications"

import { discardAccountCache } from "./account-cache"
import { api, readJson } from "./api-client"
import { botKeys } from "./bot-keys"
import { type HubMethod, hubInvalidations, hubResyncOnReconnect } from "./hub-invalidation"
import { HUB_RESOURCES, type HubResource, hubKeys } from "./hub-keys"
import { reconcileHubMessage } from "./hub-realtime"

const HUB_READY_TIMEOUT_MS = 10_000

async function waitForHub(ready: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Could not connect to Vex. Reload the app and try again.")),
      HUB_READY_TIMEOUT_MS,
    )
  })

  try {
    await Promise.race([ready, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Hub commands. Each resolves once the write lands; the resources it affects are invalidated in
 * the background (`hubInvalidations`), so callers never wait on refetches.
 */
export interface HubActions {
  createBot: (input: CreateBotInput) => Promise<Bot>
  previewBotAvatar: (input: PreviewBotAvatarInput) => Promise<{
    avatar: OrbLook
    source: AvatarSource
  }>
  greetingContext: (input: GreetingContextInput) => Promise<GreetingContext | null>
  updateBot: (input: UpdateBotInput) => Promise<Bot>
  /** Does not reconcile: navigate away first, then call `forgetBot`. */
  deleteBot: (botId: number) => Promise<void>
  draftRole: (input: { name: string; notes: string }) => Promise<string>
  createRoom: (input: CreateRoomInput) => Promise<Room>
  updateRoom: (input: UpdateRoomInput) => Promise<void>
  deleteRoom: (roomId: number) => Promise<void>
  createProject: (input: CreateProjectInput) => Promise<Project>
  updateProject: (input: UpdateProjectInput) => Promise<Project>
  deleteProject: (projectId: number) => Promise<void>
  /** A new chat of a CLI bot, bound to the project; returns where to open it. */
  startProjectChat: (input: StartProjectChatInput) => Promise<{ botId: number; threadId: number }>
  /** A project's setup command and branch prefix. */
  setProjectSettings: (input: ProjectSettingsInput) => Promise<Project>
  /** Adds a bot to a project's team, or takes it off. */
  setProjectTeam: (input: ProjectTeamInput) => Promise<Project>
  changeCommitment: (input: ChangeCommitmentInput) => Promise<Commitment>
  setCommitmentChecks: (input: SetCommitmentChecksInput) => Promise<Commitment>
  snoozeCommitment: (input: SnoozeCommitmentInput) => Promise<Commitment>
  editCommitment: (input: EditCommitmentInput) => Promise<Commitment>
  checkCommitmentNow: (input: CheckCommitmentNowInput) => Promise<void>
  updateInboxThread: (input: UpdateInboxThreadInput) => Promise<InboxThreadState | null>
  restoreInboxThread: (input: RestoreInboxThreadInput) => Promise<void>
  setApiKey: (input: SetApiKeyInput) => Promise<void>
  removeApiKey: (provider: ApiKeySummary["provider"]) => Promise<void>
  setCustomProvider: (input: CustomProviderInput) => Promise<void>
  removeCustomProvider: () => Promise<void>
  connectMcpServer: (input: ConnectMcpServerInput) => Promise<McpServerSummary>
  disconnectMcpServer: (serverId: string) => Promise<void>
  /** The Plugins screen's rows, or [] when this deployment has no Composio key. */
  listPlugins: () => Promise<PluginRow[]>
  /** Starts a plugin sign-in and returns the hosted page to open. */
  connectPlugin: (toolkit: string) => Promise<{ redirectUrl: string }>
  /** Removes the active Composio connection for one toolkit; the row stays, disconnected. */
  disconnectPlugin: (toolkit: string) => Promise<void>
  setBotServers: (botId: number, serverIds: string[]) => Promise<void>
  setBotTool: (input: SetBotToolInput) => Promise<void>
  checkSandbox: () => Promise<{ running: boolean; codex: string; claude: string }>
  setUserMemory: (body: string) => Promise<void>
  userMemoryHistory: () => Promise<MemoryRevision[]>
  restoreUserMemory: (input: RestoreMemoryInput) => Promise<void>
  setPersonLimit: (input: SetPersonLimitInput) => Promise<void>
  saveSkill: (markdown: string, id?: number) => Promise<Skill>
  previewSkills: (input: string) => Promise<SkillPreview>
  installSkills: (input: InstallSkillsInput) => Promise<Skill[]>
  deleteSkill: (id: number) => Promise<void>
  setSkillGlobal: (id: number, global: boolean) => Promise<void>
  setBotSkills: (botId: number, skillIds: number[]) => Promise<void>
  testPush: () => Promise<{ sent: number; total: number }>
  createRunnerPairing: () => Promise<{ pairToken: string; expiresAt: number }>
  provisionManagedComputer: () => Promise<void>
  removeManagedComputer: () => Promise<void>
  renameRunner: (runnerId: string, name: string) => Promise<void>
  deleteRunner: (runnerId: string) => Promise<void>
  uninstallRunner: (runnerId: string) => Promise<void>
  startEngineLogin: (engineId: LoginEngineId) => Promise<LoginPrompt>
  engineLoginStatus: (engineId: LoginEngineId) => Promise<EngineLoginStatus>
  submitEngineLogin: (engineId: LoginEngineId, code: string) => Promise<EngineLoginStatus>
  installTemplate: (
    templateId: string,
    timezone?: string,
    avatar?: OrbLook,
  ) => Promise<InstallTemplateResult>
  publishTemplate: (input: PublishTemplateInput) => Promise<TemplateListing>
  unpublishTemplate: (templateId: string) => Promise<void>
  setBrowserSiteBots: (site: string, botIds: number[]) => Promise<void>
  forgetBrowserSite: (site: string) => Promise<void>
  actOnDeskCard: (
    input: ActOnDeskCardInput,
  ) => Promise<{ botId: number; threadId: number; turnId: number | null }>
  updateDeskCard: (input: UpdateDeskCardInput) => Promise<void>
  setNotificationSettings: (input: NotificationSettings) => Promise<void>
  addStandingPermission: (input: AddStandingPermissionInput) => Promise<StandingPermission>
  updateStandingPermission: (input: UpdateStandingPermissionInput) => Promise<StandingPermission>
  deleteStandingPermission: (input: DeleteStandingPermissionInput) => Promise<void>
}

/** What `HubProvider` shares: account identity, commands and cache reconciliation helpers. */
export interface HubContextValue {
  userId: string
  actions: HubActions
  /** Invalidates what a command affects; await it only when the next step needs fresh data. */
  invalidateFor: (method: HubMethod) => Promise<void>
  /** After a bot is deleted and its pages left: drops its caches, then refreshes the roster. */
  forgetBot: (botId: number) => Promise<void>
}

/** A first open trusts snapshots read this recently (the loader's); older ones are re-read. */
const FIRST_OPEN_FRESH_MS = 5000

const RESYNC_RESOURCES = HUB_RESOURCES.filter((resource) => hubResyncOnReconnect[resource])

const HubContext = createContext<HubContextValue | null>(null)

/** Owns one live transport, not server data. Cache observers live at their consumers. */
export function HubProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const queryClient = useQueryClient()

  const active = useRef(true)
  const opened = useRef(false)

  const pendingDiscard = useRef<{ userId: string; timer: ReturnType<typeof setTimeout> } | null>(
    null,
  )

  const invalidateFor = useCallback(
    async (method: HubMethod) => {
      const resources: readonly HubResource[] = hubInvalidations[method]

      await Promise.all(
        resources.map((resource) =>
          queryClient.invalidateQueries({ queryKey: hubKeys.resource(userId, resource) }),
        ),
      )
    },
    [queryClient, userId],
  )

  const resync = useCallback(
    (first: boolean) => {
      const freshSince = Date.now() - FIRST_OPEN_FRESH_MS

      for (const resource of RESYNC_RESOURCES) {
        // A reconnect may have missed broadcasts, so it restarts in-flight reads too. A first open
        // only missed the gap since the loader's read, so it keeps fresh and in-flight reads.
        void queryClient.invalidateQueries(
          {
            queryKey: hubKeys.resource(userId, resource),
            predicate: (query) => !first || query.state.dataUpdatedAt < freshSince,
          },
          { cancelRefetch: !first },
        )
      }
    },
    [queryClient, userId],
  )

  const hub = useAgent({
    ...agentSocketTarget(),
    agent: "user-hub",
    name: userId,
    onOpen: () => {
      if (!active.current) return

      const first = !opened.current

      opened.current = true
      resync(first)
    },
    onMessage: (event: MessageEvent) => {
      if (!active.current) return

      try {
        const data: unknown = JSON.parse(String(event.data))

        showNotification(data)
        reconcileHubMessage(queryClient, userId, data)
      } catch {
        // Ignore non-JSON SDK frames; validated resource frames alone update the cache.
      }
    },
  })

  const hubRef = useLatest(hub)

  useEffect(() => {
    if (!desktopBridge()) void refreshWebNotifications(userId).catch(() => undefined)
  }, [userId])

  useEffect(() => {
    active.current = true

    // StrictMode re-runs this effect for the same account: keep the cache the loader filled.
    const pending = pendingDiscard.current

    if (pending?.userId === userId) {
      clearTimeout(pending.timer)
      pendingDiscard.current = null
    }

    return () => {
      active.current = false

      const timer = setTimeout(() => {
        pendingDiscard.current = null
        discardAccountCache(queryClient, userId)
      }, 0)

      pendingDiscard.current = { userId, timer }
    }
  }, [queryClient, userId])

  const send = useCallback(
    async <T,>(method: HubMethod, args: unknown[] = []): Promise<T> => {
      const transport = hubRef.current

      await waitForHub(transport.ready)

      if (!active.current) throw new Error("Sign in again to continue.")

      const result = await transport.call<T>(method, args)

      if (!active.current) throw new Error("Your session changed. Reload to continue.")

      return result
    },
    [hubRef],
  )

  const call = useCallback(
    async <T,>(method: HubMethod, args: unknown[] = []): Promise<T> => {
      const result = await send<T>(method, args)

      void invalidateFor(method)

      return result
    },
    [send, invalidateFor],
  )

  const engineLogin = useCallback(
    async (method: "engineLoginStatus" | "submitEngineLogin", args: unknown[]) => {
      const status = await send<EngineLoginStatus>(method, args)

      // Only a finished sign-in stores a key; pending polls change nothing cached.
      if (status.state === "done") void invalidateFor(method)

      return status
    },
    [send, invalidateFor],
  )

  // The next screen after a create reads the roster; list the new entry before its refetch lands.
  const remember = useCallback(
    (resource: "bots" | "rooms" | "projects", item: { id: number }) => {
      queryClient.setQueryData<{ id: number }[]>(hubKeys.resource(userId, resource), (list) =>
        list && !list.some((entry) => entry.id === item.id) ? [...list, item] : list,
      )
    },
    [queryClient, userId],
  )

  const forgetBot = useCallback(
    async (botId: number) => {
      const queryKey = botKeys.bot(userId, botId)

      await queryClient.cancelQueries({ queryKey })
      queryClient.removeQueries({ queryKey })
      await invalidateFor("deleteBot")
    },
    [queryClient, userId, invalidateFor],
  )

  const actions = useMemo<HubActions>(
    () => ({
      createBot: async (input) => {
        const bot = await call<Bot>("createBot", [input])

        remember("bots", bot)

        return bot
      },
      previewBotAvatar: (input) => call("previewBotAvatar", [input]),
      greetingContext: (input) => call("greetingContext", [input]),
      updateBot: (input) => call("updateBot", [input]),
      deleteBot: (botId) => send("deleteBot", [{ botId }]),
      draftRole: (input) => call("draftRole", [input]),
      createRoom: async (input) => {
        const room = await call<Room>("createRoom", [input])

        remember("rooms", room)

        return room
      },
      updateRoom: (input) => call("updateRoom", [input]),
      deleteRoom: (roomId) => call("deleteRoom", [{ roomId }]),
      createProject: async (input) => {
        const project = await call<Project>("createProject", [input])

        remember("projects", project)

        return project
      },
      updateProject: (input) => call("updateProject", [input]),
      deleteProject: (projectId) => call("deleteProject", [{ projectId }]),
      startProjectChat: (input) => call("startProjectChat", [input]),
      setProjectSettings: (input) => call("setProjectSettings", [input]),
      setProjectTeam: (input) => call("setProjectTeam", [input]),
      changeCommitment: (input) => call("changeCommitment", [input]),
      setCommitmentChecks: (input) => call("setCommitmentChecks", [input]),
      snoozeCommitment: (input) => call("snoozeCommitment", [input]),
      editCommitment: (input) => call("editCommitment", [input]),
      checkCommitmentNow: (input) => call("checkCommitmentNow", [input]),
      updateInboxThread: (input) => call("updateInboxThread", [input]),
      restoreInboxThread: (input) => call("restoreInboxThread", [input]),
      setApiKey: (input) => call("setApiKey", [input]),
      removeApiKey: (provider) => call("removeApiKey", [{ provider }]),
      setCustomProvider: (input) => call("setCustomProvider", [input]),
      removeCustomProvider: () => call("removeCustomProvider"),
      connectMcpServer: async (input) => {
        const server = await readJson(api.v1["mcp-servers"].$post({ json: input }))

        if (!active.current) throw new Error("Your session changed. Reload to continue.")

        void invalidateFor("connectMcpServer")

        return server
      },
      disconnectMcpServer: async (serverId) => {
        await readJson(api.v1["mcp-servers"][":serverId"].$delete({ param: { serverId } }))

        if (!active.current) throw new Error("Your session changed. Reload to continue.")

        void invalidateFor("disconnectMcpServer")
      },
      listPlugins: () => call("listPlugins"),
      connectPlugin: (toolkit) =>
        call("connectPlugin", [{ toolkit, surface: desktopBridge() ? "desktop" : "web" }]),
      disconnectPlugin: (toolkit) => call("disconnectPlugin", [{ toolkit }]),
      setBotServers: (botId, serverIds) => call("setBotServers", [{ botId, serverIds }]),
      setBotTool: (input) => call("setBotTool", [input]),
      checkSandbox: () => call("checkSandbox"),
      setUserMemory: (body) => call("setUserMemory", [{ body }]),
      userMemoryHistory: () => call("userMemoryHistory"),
      restoreUserMemory: (input) => call("restoreUserMemory", [input]),
      setPersonLimit: (input) => call("setPersonLimit", [input]),
      saveSkill: (markdown, id) => {
        const input: SaveSkillInput = { markdown }

        if (!isUndefined(id)) input.id = id

        return call("saveSkill", [input])
      },
      previewSkills: (input) => call("previewSkills", [{ input }]),
      installSkills: (input) => call("installSkills", [input]),
      deleteSkill: (id) => call("deleteSkill", [{ id }]),
      setSkillGlobal: (id, global) => call("setSkillGlobal", [{ id, global }]),
      setBotSkills: (botId, skillIds) => call("setBotSkills", [{ botId, skillIds }]),
      testPush: () => call("testPush"),
      createRunnerPairing: () => call("createRunnerPairing"),
      provisionManagedComputer: () => call("provisionManagedComputer"),
      removeManagedComputer: () => call("removeManagedComputer"),
      renameRunner: (runnerId, name) => call("renameRunner", [{ runnerId, name }]),
      deleteRunner: (runnerId) => call("deleteRunner", [{ runnerId }]),
      uninstallRunner: (runnerId) => call("uninstallRunner", [{ runnerId }]),
      setBrowserSiteBots: (site, botIds) => call("setBrowserSiteBots", [{ site, botIds }]),
      forgetBrowserSite: (site) => call("forgetBrowserSite", [{ site }]),
      actOnDeskCard: (input) => call("actOnDeskCard", [input]),
      updateDeskCard: (input) => call("updateDeskCard", [input]),
      setNotificationSettings: (input) => call("setNotificationSettings", [input]),
      addStandingPermission: (input) => call("addStandingPermission", [input]),
      updateStandingPermission: (input) => call("updateStandingPermission", [input]),
      deleteStandingPermission: (input) => call("deleteStandingPermission", [input]),
      startEngineLogin: (engineId) => call("startEngineLogin", [{ engineId }]),
      engineLoginStatus: (engineId) => engineLogin("engineLoginStatus", [{ engineId }]),
      submitEngineLogin: (engineId, code) => engineLogin("submitEngineLogin", [{ engineId, code }]),
      installTemplate: async (templateId, timezone, avatar) => {
        const input: InstallTemplateInput = { templateId }

        if (!isUndefined(timezone)) input.timezone = timezone

        if (!isUndefined(avatar)) input.avatar = avatar

        const result = await call<InstallTemplateResult>("installTemplate", [input])

        remember("bots", result.bot)

        return result
      },
      publishTemplate: (input) => call("publishTemplate", [input]),
      unpublishTemplate: (templateId) => call("unpublishTemplate", [{ templateId }]),
    }),
    [call, send, engineLogin, remember, invalidateFor],
  )

  const value = useMemo(
    () => ({ userId, actions, invalidateFor, forgetBot }),
    [userId, actions, invalidateFor, forgetBot],
  )

  return <HubContext value={value}>{children}</HubContext>
}

/** Stable commands and account identity, without subscribing to any server resource. */
export function useHubActions() {
  const context = use(HubContext)

  if (!context) throw new Error("useHubActions needs a HubProvider above it")

  return context
}
