import { botAgentName, roomAgentName } from "@vex/core/auth/access"
import { type AvatarSource, type OrbLook } from "@vex/core/bots/avatars"
import { BotId } from "@vex/core/bots/schema"
import {
  type Bot,
  CreateBotInput,
  PreviewBotAvatarInput,
  DeleteBotInput,
  DraftRoleInput,
  UpdateBotInput,
} from "@vex/core/bots/schema"
import {
  SetBrowserSiteBotsInput,
  ForgetBrowserSiteInput,
  SaveBrowserSitesInput,
  RefreshBrowserSitesInput,
  type BrowserSite,
} from "@vex/core/browser/schema"
import { ChatLinkKeysInput, type LinkedChat, LinkedChatsInput } from "@vex/core/chat/links-schema"
import {
  BotCommitmentInput,
  ChangeCommitmentInput,
  CheckCommitmentNowInput,
  CommitmentIdInput,
  type Commitment,
  type CommitmentCheck,
  type CommitmentEvent,
  EditCommitmentInput,
  SetCommitmentChecksInput,
  SnoozeCommitmentInput,
} from "@vex/core/commitments/schema"
import { type ToolResultText } from "@vex/core/connectors/mcp/results"
import {
  ConnectMcpServerInput,
  DisconnectMcpServerInput,
  type McpDirectoryEntry,
  SearchMcpDirectoryInput,
  type McpServerSummary,
  SetBotServersInput,
  SetBotToolInput,
} from "@vex/core/connectors/mcp/schema"
import {
  ActOnDeskCardInput,
  BotDeskPostInput,
  type DeskCard,
  UpdateDeskCardInput,
} from "@vex/core/desk/schema"
import type { AcpCredentials } from "@vex/core/engines/acp-profiles"
import { CUSTOM_ENGINE_ID, type EngineKey, EngineKeyProvider } from "@vex/core/engines/catalog"
import type { LoginPrompt } from "@vex/core/engines/cli-login"
import { CustomProviderInput, type CustomProviderSummary } from "@vex/core/engines/custom-provider"
import {
  CLAUDE_HOSTED_LOGIN_PAUSED,
  EngineLoginInput,
  SubmitEngineLoginInput,
  type EngineLoginStatus,
} from "@vex/core/engines/login-schema"
import type { ModelInfo } from "@vex/core/engines/models-schema"
import {
  ListModelsInput,
  type ModelFacts,
  ModelFactsInput,
  WorkersModelInput,
} from "@vex/core/engines/models-schema"
import type { PlanUsage } from "@vex/core/engines/plan-usage-schema"
import {
  ClearEngineFailuresInput,
  type EngineStatus,
  NoteEngineFailureInput,
} from "@vex/core/engines/status"
import {
  type InboxEntry,
  type InboxItem,
  type InboxThreadState,
  RestoreInboxThreadInput,
  UpdateInboxThreadInput,
} from "@vex/core/inbox/schema"
import { type GreetingContext, GreetingContextInput } from "@vex/core/jev/greeting-schema"
import {
  BotUserMemoryInput,
  type MemoryRevision,
  RestoreMemoryInput,
} from "@vex/core/memory/history-schema"
import { SetUserMemoryInput, WriteUserMemoryInput } from "@vex/core/memory/schema"
import { PushNotice } from "@vex/core/notify/push-messages"
import { type NotificationRecord, NotificationSettings } from "@vex/core/notify/schema"
import { ConnectObsidianVault, type ObsidianVault } from "@vex/core/plugins/obsidian"
import type { PluginRow } from "@vex/core/plugins/schema"
import {
  CreateProjectInput,
  type DirListing,
  ListDirsInput,
  type Project,
  ProjectId,
  type ProjectChat,
  ProjectIdInput,
  ProjectPath,
  ProjectSettingsInput,
  ProjectTeamInput,
  StartProjectChatInput,
  UpdateProjectInput,
} from "@vex/core/projects/schema"
import {
  type ActionCategory,
  AddStandingPermissionInput,
  DeleteStandingPermissionInput,
  type PermissionsChangedMessage,
  type StandingPermission,
  StandingRuleDraft,
  UpdateStandingPermissionInput,
} from "@vex/core/protocol/permissions"
import { RenameRunnerInput, RunnerIdInput, type RunnerSummary } from "@vex/core/protocol/runner"
import {
  CreateRoomInput,
  type Room,
  RoomId,
  RoomIdInput,
  UpdateRoomInput,
} from "@vex/core/rooms/schema"
import { bindStandingRule } from "@vex/core/rules/bind"
import {
  SetBotSkillsInput,
  SetSkillGlobalInput,
  SaveSkillInput,
  InstallSkillsInput,
  PreviewSkillsInput,
  type SkillPreview,
  SkillIdInput,
  type Skill,
} from "@vex/core/skills/schema"
import { type SkillDoc } from "@vex/core/skills/skill-md"
import {
  BotTemplateInput,
  InstallTemplateInput,
  type InstallTemplateResult,
  PublishTemplateInput,
  TemplateIdInput,
  type TemplateListing,
} from "@vex/core/templates/template-schema"
import { ToolDef } from "@vex/core/tools/schema"
import { type Person } from "@vex/core/usage/schema"
import { SetPersonLimitInput } from "@vex/core/usage/schema"
import { errorMessage } from "@vex/core/utils/errors"
import {
  type ApiKeyProvider,
  cloudflareGatewayBaseUrl,
  CloudflareGatewayCredential,
  type ApiKeySummary,
  RemoveApiKeyInput,
  SetApiKeyInput,
} from "@vex/core/vault/key-schema"
import type { AcpModel } from "@vex/engines/acp-client"
import { checkCustomKey, checkKey } from "@vex/engines/model-lists"
import {
  posthogEnabled,
  type ProductFeature,
  trackProductFeature,
} from "@vex/server/analytics/posthog"
import { accountSessionCanNotify } from "@vex/server/auth/workos"
import {
  deleteStandingPermission,
  revokeMatchingStandingAllow,
  saveStandingPermission,
  standingPermissionsOf,
  updateStandingPermission,
} from "@vex/server/chat/permission-store"
import { verifyMcpTokenRotation } from "@vex/server/connectors/mcp/oauth-provider"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { GitHubCiStore } from "@vex/server/github-automation/ci-store"
import { GitHubAutomationStore } from "@vex/server/github-automation/store"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import {
  RegisterWebPushInput,
  UnregisterWebPushInput,
  registerWebPush,
  unregisterWebPush,
} from "@vex/server/notify/web-push"
import { composioClientOf } from "@vex/server/plugins/composio"
import { AccountAccess, isDisabled } from "@vex/server/usage/monthly-turns"
import {
  Agent,
  type AgentMcpOAuthProvider,
  type Connection,
  type ConnectionContext,
  getAgentByName,
} from "agents"
import { z } from "zod"

import {
  SocketSessionHash,
  agentSessionLive,
  sessionCallable as callable,
  agentSessionReady,
  agentSessionTags,
  agentUpgradeLive,
  broadcastToAgentSessions,
} from "../transport/agents"
import { cancelOrphanSchedules } from "./schedules"
import { HubAccount } from "./user-hub/account"
import { UserHubBots } from "./user-hub/bots"
import { HubBrowser } from "./user-hub/browser"
import { HubCommitments } from "./user-hub/commitments"
import { HubConnectors } from "./user-hub/connectors"
import { HubCredentials } from "./user-hub/credentials"
import { HubDesk } from "./user-hub/desk"
import { HubEngines } from "./user-hub/engines"
import { HubInbox } from "./user-hub/inbox"
import { UserHubMemory } from "./user-hub/memory"
import { HubNotifications } from "./user-hub/notifications"
import {
  ChangeObsidianVault,
  DisconnectObsidianVault,
  ObsidianBotInput,
  changeObsidianVault,
  disconnectObsidianVault,
  obsidianVaults,
  saveObsidianVault,
} from "./user-hub/obsidian"
import {
  ConnectPluginInput as ConnectPluginInputSchema,
  type ConnectPluginInput,
  COMPOSIO_SERVER_NAME,
  DisconnectPluginInput as DisconnectPluginInputSchema,
  type DisconnectPluginInput,
  HubPlugins,
  ListPluginsInput as ListPluginsInputSchema,
  type ListPluginsInput,
  type PluginConnectAnswer,
} from "./user-hub/plugins"
import { UserHubProjects } from "./user-hub/projects"
import { UserHubRooms } from "./user-hub/rooms"
import { collectRuleTools } from "./user-hub/rule-tools"
import { HubSkills } from "./user-hub/skills"
import { UserHubTemplates } from "./user-hub/templates"

/** What a revocation did, in the chat's own words: targets taken out of a rule, or rules turned off. */
function revocationNote(revoked: readonly StandingPermission[], category: ActionCategory): string {
  if (revoked.length === 0) return "[No matching auto-allow rule was active to remove.]"

  const off = revoked.filter((rule) => !rule.enabled).length
  const narrowed = revoked.length - off
  const words = category.replaceAll("_", " ")

  if (off === 0) {
    return `[Standing permission updated: removed that target from ${narrowed} auto-allow rule(s) about ${words}. Acknowledge briefly.]`
  }

  if (narrowed === 0) {
    return `[Standing permission updated: turned off ${off} auto-allow rule(s) matching ${words}. Acknowledge briefly.]`
  }

  return `[Standing permission updated: removed that target from ${narrowed} auto-allow rule(s) about ${words} and turned off ${off}. Acknowledge briefly.]`
}

/** What applying a rule from a chat did: the rule it saved, or the reason it saved nothing. */
export interface AppliedStandingRule {
  saved: StandingPermission | null
  revoked: StandingPermission[]
  note: string
  /** Why no rule exists, in the person's words, when the wording could not be bound. */
  refused: string | null
}

/** Per-user Durable Object facade: validates RPC inputs and composes owner-local workflows. */
export class UserHub extends Agent<Env> {
  private computerChanging = false

  private async changeComputer<T>(
    change: () => Promise<T>,
    target: string,
    removal?: string,
  ): Promise<T> {
    if (this.computerChanging) throw new Error("Your computer is already being updated.")

    this.computerChanging = true

    try {
      let key = `computer-removal:${target}`

      if (target.startsWith("runner:")) {
        const runnerId = target.slice("runner:".length)
        const managed = await this.env.RUNNER_HUB.getByName(this.name).ownsManagedComputer(runnerId)

        if (managed && removal) throw new Error("Remove this computer from its cloud settings.")

        if (managed) key = "computer-removal:managed"
      }

      const pending = await this.ctx.storage.get<string>(key)

      if (pending && pending !== removal) {
        const replacingUninstall =
          pending.startsWith("uninstall:") &&
          (removal?.startsWith(`uninstall:${target.slice("runner:".length)}:`) ||
            removal === `delete:${target.slice("runner:".length)}`)

        if (!replacingUninstall) {
          await this.resumeComputerRemoval(pending)
          await this.ctx.storage.delete(key)
        }
      }

      if (removal) await this.ctx.storage.put(key, removal)

      const result = await change()

      if (removal) await this.ctx.storage.delete(key)

      return result
    } finally {
      this.computerChanging = false
    }
  }

  private async resumeComputerRemoval(removal: string): Promise<void> {
    if (removal === "managed") {
      await this.removeCloudComputer()

      return
    }

    const separator = removal.indexOf(":")
    const action = removal.slice(0, separator)
    const value = removal.slice(separator + 1)
    const last = value.lastIndexOf(":")
    const input = RunnerIdInput.parse({
      runnerId: action === "uninstall" ? value.slice(0, last) : value,
    })

    if (action === "delete") return this.account.deleteRunner(input)

    if (action === "uninstall") {
      const runners = await this.account.listRunners()

      if (runners.some((runner) => runner.id === input.runnerId)) {
        throw new Error("Retry the computer uninstall or remove the computer in Settings.")
      }

      await this.account.uninstallRunner(input, value.slice(last + 1))

      return
    }

    throw new Error("Could not resume the computer removal.")
  }

  private async removeCloudComputer(): Promise<boolean> {
    const hub = this.env.RUNNER_HUB.getByName(this.name)
    const removal = await hub.removeManagedComputer()

    if (!removal) return true

    if (removal.state === "setup-incomplete") return false

    const { runnerId } = removal

    this.sql`UPDATE bots SET runner_id = NULL WHERE runner_id = ${runnerId}`
    await hub.finishManagedComputerRemoval(runnerId)

    return true
  }

  private accessInstance: AccountAccess | undefined
  private get access(): AccountAccess {
    return (this.accessInstance ??= new AccountAccess(this.env, this.name))
  }

  private notificationsInstance: HubNotifications | undefined
  private get notifications(): HubNotifications {
    return (this.notificationsInstance ??= new HubNotifications({
      env: this.env,
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      getBot: (id) => this.bots.getBot(id),
      hasBot: (id) => this.bots.hasBot(id),
      hasRoom: (id) => this.rooms.hasRoom(id),
      hasConnections: () => [...this.getConnections()].length > 0,
      hasOpenCard: async (botId, cardId) => {
        const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

        return bot.hasOpenCard({ cardId })
      },
      hasOpenPermissionRequest: async (botId, input) => {
        const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

        return bot.hasOpenPermissionRequest(input)
      },
      sessionCanNotify: async (hash) =>
        (await accountSessionCanNotify(this.env, this.name, hash)) &&
        !(await this.access.disabled(Date.now())),
      broadcast: (message) => this.broadcast(message),
      waitUntil: (task) => this.ctx.waitUntil(task),
      schedule: async (when, callback) => {
        await this.schedule(when, callback)
      },
      listSchedules: () => this.listSchedules(),
      cancelSchedule: async (id) => {
        await this.cancelSchedule(id)
      },
    }))
  }

  private commitmentsInstance: HubCommitments | undefined
  private get commitments(): HubCommitments {
    return (this.commitmentsInstance ??= new HubCommitments({
      storage: this.ctx.storage,
      getBot: (id) => this.bots.getBot(id),
      listBots: () => this.bots.listBots(),
      commitmentChat: async (botId, input) => {
        const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

        return bot.commitmentChat(input)
      },
      runCommitmentCheck: async (botId, input) => {
        const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

        return bot.runCommitmentCheck(input)
      },
      queueNotice: (notice) => this.notifications.queueNotice(notice),
      kickNotifications: () => this.notifications.kickNotifications(),
      broadcast: (message) => this.broadcast(message),
      waitUntil: (task) => this.ctx.waitUntil(task),
      schedule: async (when, callback) => {
        await this.schedule(when, callback)
      },
      listSchedules: () => this.listSchedules(),
      cancelSchedule: async (id) => {
        await this.cancelSchedule(id)
      },
    }))
  }

  private deskInstance: HubDesk | undefined
  private get deskModule(): HubDesk {
    return (this.deskInstance ??= new HubDesk({
      storage: this.ctx.storage,
      listBots: () => this.bots.listBots(),
      deskRun: async (botId, input) => {
        const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

        return bot.deskRun(input)
      },
      queueNotice: (notice) => this.notifications.queueNotice(notice),
      kickNotifications: () => this.notifications.kickNotifications(),
      broadcast: (message) => this.broadcast(message),
      schedule: async (when, callback) => {
        await this.schedule(when, callback)
      },
    }))
  }

  private inboxInstance: HubInbox | undefined
  private get inboxModule(): HubInbox {
    return (this.inboxInstance ??= new HubInbox({
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      listBots: () => this.bots.listBots(),
      inboxItems: async (botId) => {
        const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

        return bot.inboxItems()
      },
      broadcast: (message) => this.broadcast(message),
      schedule: async (when, callback) => {
        await this.schedule(when, callback)
      },
      now: () => Date.now(),
      defer: (callback, ms) => {
        const timer = setTimeout(callback, ms)

        return () => clearTimeout(timer)
      },
    }))
  }

  private credentialsInstance: HubCredentials | undefined
  private get credentials(): HubCredentials {
    return (this.credentialsInstance ??= new HubCredentials({
      name: this.name,
      env: this.env,
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      verifyMcpTokens: (keys) => verifyMcpTokenRotation(this.ctx.storage, this.name, keys),
      refreshModels: (engine) => this.engines.refreshModels(engine),
      checkKey: (provider, key) => checkKey(provider, key),
    }))
  }

  private browserInstance: HubBrowser | undefined
  private get browser(): HubBrowser {
    return (this.browserInstance ??= new HubBrowser({
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      key: () => this.credentials.key(),
      openingKeys: () => this.credentials.openingKeys(),
    }))
  }

  private connectorsInstance: HubConnectors | undefined
  private get connectors(): HubConnectors {
    return (this.connectorsInstance ??= new HubConnectors({
      name: this.name,
      env: this.env,
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      mcp: this.mcp,
      addMcpServer: this.addMcpServer.bind(this),
      removeMcpServer: (...args) => this.removeMcpServer(...args),
      getMcpServers: () => this.connectorMcpServers(),
      listSkills: () => this.skills.listSkills(),
      storeInstalledSkill: (...args) => this.skills.storeInstalledSkill(...args),
      key: () => this.credentials.key(),
      openingKeys: () => this.credentials.openingKeys(),
      pluginServerId: () => this.plugins.serverId(),
      pluginsConfigured: () => this.plugins.configured,
    }))
  }

  private pluginsInstance: HubPlugins | undefined
  private get plugins(): HubPlugins {
    return (this.pluginsInstance ??= new HubPlugins({
      userId: this.name,
      sql: this.sql.bind(this),
      composio: composioClientOf(this.env),
      origin: this.env.VEX_ORIGIN,
      connectMcpServer: async (id, url, fetch) => {
        // The hub owns this server's durable identity. The SDK's in-memory connect path
        // keeps its credential and transport out of the SDK registry and restore workflow.
        try {
          await this.mcp.connect(url, {
            reconnect: { id },
            transport: { type: "streamable-http", fetch },
          })

          if (this.mcp.mcpConnections[id]?.connectionState === "ready") return
        } catch {
          // The SDK may include part of a remote response in its error.
        }

        if (this.mcp.mcpConnections[id]) {
          await this.mcp.closeConnection(id).catch(() => {
            // Shutdown can also report provider error text.
          })
        }

        throw new Error("Could not connect to Composio's plugin server.")
      },
      getMcpServers: () => this.connectorMcpServers(),
    }))
  }

  private connectorMcpServers(): ReturnType<Agent<Env>["getMcpServers"]> {
    const state = this.getMcpServers()
    const server = this.plugins.server()

    if (!server || state.servers[server.id]) return state

    const connection = this.mcp.mcpConnections[server.id]

    state.servers[server.id] = {
      name: COMPOSIO_SERVER_NAME,
      server_url: server.url,
      auth_url: null,
      state: connection?.connectionState ?? "connecting",
      error: null,
      instructions: null,
      capabilities: null,
    }

    return state
  }

  private enginesInstance: HubEngines | undefined
  private get engines(): HubEngines {
    return (this.enginesInstance ??= new HubEngines({
      name: () => this.name,
      env: this.env,
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      waitUntil: (task) => this.ctx.waitUntil(task),
      getApiKey: (provider) => this.credentials.getApiKey(provider),
      setApiKey: (input) => this.credentials.setApiKey(input),
      codexLoginRevision: () => this.credentials.codexLoginRevision(),
      acceptCodexLogin: (attempt, file) => this.credentials.acceptCodexLogin(attempt, file),
      customProvider: () => this.credentials.customProvider(),
      customCredential: () => this.credentials.customCredential(),
    }))
  }

  private skillsInstance: HubSkills | undefined
  private get skills(): HubSkills {
    return (this.skillsInstance ??= new HubSkills({
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
    }))
  }

  private accountInstance: HubAccount | undefined
  private get account(): HubAccount {
    return (this.accountInstance ??= new HubAccount({
      name: () => this.name,
      env: this.env,
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      start: () => this.lifecycle.start(),
      getConnections: () => this.getConnections(),
      listBots: () => this.bots.listBots(),
      listRooms: () => this.rooms.listRooms(),
      getSchedules: () => this.getSchedules(),
      schedule: (when, callback) => this.schedule(when, callback),
    }))
  }

  private botsInstance: UserHubBots | undefined
  private get bots(): UserHubBots {
    return (this.botsInstance ??= new UserHubBots({
      userId: this.name,
      env: this.env,
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      serverIdsOf: (id) => this.connectors.serverIdsOf(id),
      toolsOffOf: (id) => this.connectors.toolsOffOf(id),
      skillIdsOf: (id) => this.skills.skillIdsOf(id),
      getApiKey: (provider) => this.credentials.getApiKey(provider),
      customProvider: () => this.credentials.customProvider(),
      broadcastDesk: () => this.deskModule.broadcastDesk(),
    }))
  }

  private templatesInstance: UserHubTemplates | undefined
  private get templates(): UserHubTemplates {
    return (this.templatesInstance ??= new UserHubTemplates({
      userId: this.name,
      env: this.env,
      sql: this.sql.bind(this),
      connectorServers: () => this.connectors.connectorState().servers,
      usedBotAvatars: () => this.bots.usedBotAvatars(),
      listBots: () => this.bots.listBots(),
      getBot: (id) => this.bots.getBot(id),
      createBot: (input) => this.bots.createBot(input),
      updateBot: (input) => this.bots.updateBot(input),
      listSkills: () => this.skills.listSkills(),
      saveSkill: (...args) => this.skills.saveSkill(...args),
      giveSkillToBot: (botId, skillId) => this.skills.giveSkillToBot(botId, skillId),
      setBotServers: (input) => this.connectors.setBotServers(input),
      customProvider: () => this.credentials.customProvider(),
    }))
  }

  private roomsInstance: UserHubRooms | undefined
  private get rooms(): UserHubRooms {
    return (this.roomsInstance ??= new UserHubRooms({
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      destroyRoom: async (roomId) => {
        const room = await getAgentByName(this.env.ROOM_AGENT, roomAgentName(this.name, roomId))

        await room.destroy()
      },
    }))
  }

  private projectsInstance: UserHubProjects | undefined
  private get projects(): UserHubProjects {
    return (this.projectsInstance ??= new UserHubProjects({
      userId: this.name,
      env: this.env,
      storage: this.ctx.storage,
      getBot: (id) => this.bots.getBot(id),
      hasBot: (id) => this.bots.hasBot(id),
      listBots: () => this.bots.listBots(),
      listRunners: () => this.account.listRunners(),
    }))
  }

  private memoryInstance: UserHubMemory | undefined
  private get memory(): UserHubMemory {
    return (this.memoryInstance ??= new UserHubMemory({
      storage: this.ctx.storage,
      sql: this.sql.bind(this),
      getBot: (id) => this.bots.getBot(id),
    }))
  }

  override async fetch(request: Request): Promise<Response> {
    await this.lifecycle.start()

    return this.ctx.blockConcurrencyWhile(async () => {
      const disabled = await isDisabled(this.env, this.name)

      if (disabled) return new Response("Unauthorized", { status: 401 })

      const current = await agentUpgradeLive(this.env, this.name, request)

      if (!current) return new Response("Unauthorized", { status: 401 })

      const response = await super.fetch(request)
      const blocked = await isDisabled(this.env, this.name)

      if (!blocked) return response

      for (const connection of this.getConnections()) connection.close(1008, "Account disabled")

      return new Response("Unauthorized", { status: 401 })
    })
  }

  override getConnectionTags(_connection: Connection, { request }: ConnectionContext): string[] {
    return agentSessionTags(request)
  }

  override shouldSendProtocolMessages(connection: Connection): boolean {
    return agentSessionReady(connection)
  }

  override broadcast(message: string | ArrayBuffer | ArrayBufferView, without?: string[]): void {
    broadcastToAgentSessions(this.getConnections(), message, without)
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.lifecycle.start()

    if (await this.access.disabled(Date.now())) {
      this.ctx.waitUntil(this.account.disconnectAccount())
      socket.close(1008, "Account disabled")

      return
    }

    const signedIn = await agentSessionLive(this.env, this.name, this.ctx.getTags(socket))

    if (!signedIn) {
      socket.close(1008, "Session ended")

      return
    }

    await this.lifecycle.webSocketMessage(socket, message)
  }

  /** Closes all open account sockets after the owner disables the account. */
  async disconnectAccount(): Promise<void> {
    return this.account.disconnectAccount()
  }

  /** Closes open account sockets after a session ended; running work continues. */
  async disconnectSessions(input?: string): Promise<void> {
    const tokenHash = SocketSessionHash.parse(input)

    return this.account.disconnectSessions(tokenHash)
  }

  override onStart(): void {
    applyMigrations(this.ctx.storage, USER_HUB_MIGRATIONS)
    this.skills.seedSkills()
    this.bots.ensureVector()
    this.bots.assignLegacyOrbs()
    this.ctx.waitUntil(this.credentials.resealOld())
    this.ctx.waitUntil(this.account.scheduleUploadSweep())
    // Also retires the every-minute drain cron older hubs scheduled (see `drainPlan`).
    this.ctx.waitUntil(this.notifications.planNotificationDrain(false))
    this.ctx.waitUntil(this.commitments.planChecks())
    this.ctx.waitUntil(cancelOrphanSchedules(this))

    // MCP OAuth lands on /agents/user-hub/<userId>/callback, then on a page that reopens the
    // desktop app (the SDK adds `?error=` on failure).
    this.mcp.configureOAuthCallback({
      successRedirect: `${this.env.VEX_ORIGIN}/server-connected`,
      errorRedirect: `${this.env.VEX_ORIGIN}/server-connected`,
    })
    this.mcp.onServerStateChanged(() => this.ctx.waitUntil(this.connectors.installServerSkills()))
  }

  /** Everyone on the instance, with this month's usage and limits. Owner and admins only. */
  @callable()
  async listPeople(): Promise<Person[]> {
    return this.account.listPeople()
  }

  /** Sets a person's monthly turn cap or turns them off. Owner and admins only; never yourself. */
  @callable()
  async setPersonLimit(input: SetPersonLimitInput): Promise<void> {
    const parsed = SetPersonLimitInput.parse(input)

    return this.account.setPersonLimit(parsed)
  }

  /**
   * Deletes this user's uploads older than a day that no chat, queue or room names: files never
   * sent, and files of deleted bots and rooms. Every bot and room is asked first; if any of them
   * does not answer, the sweep throws and deletes nothing.
   */
  async sweepUploads(): Promise<void> {
    return this.account.sweepUploads()
  }

  /** Pins files while another durable object records an attachment reference. */
  async pinAttachments(input: { token: string; ids: string[] }): Promise<void> {
    const parsed = z.object({ token: z.uuid(), ids: z.array(z.uuid()) }).parse(input)

    await this.lifecycle.start()
    this.account.pinAttachments(parsed.token, parsed.ids)
  }

  /** Releases the pins for one finished admission. */
  async releaseAttachments(input: { token: string }): Promise<void> {
    const parsed = z.object({ token: z.uuid() }).parse(input)

    await this.lifecycle.start()
    this.account.releaseAttachments(parsed.token)
  }

  /** Starts this user's container if needed and reports which engine CLIs it has. */
  @callable()
  async checkSandbox(): Promise<{ running: boolean; codex: string; claude: string }> {
    return this.engines.checkSandbox()
  }

  /** Starts the engine CLI's own sign-in in the sandbox; the user finishes it at the link shown. */
  @callable()
  async startEngineLogin(input: EngineLoginInput): Promise<LoginPrompt> {
    const parsed = EngineLoginInput.parse(input)

    return this.engines.startEngineLogin(parsed)
  }

  /** A paste-back sign-in (Claude): types the user's code into the waiting CLI and seals the result. */
  @callable()
  async submitEngineLogin(input: SubmitEngineLoginInput): Promise<EngineLoginStatus> {
    const parsed = SubmitEngineLoginInput.parse(input)

    return this.engines.submitEngineLogin(parsed)
  }

  /** Polled while signing in. When the CLI has written its login, seals it like a pasted key. */
  @callable()
  async engineLoginStatus(input: EngineLoginInput): Promise<EngineLoginStatus> {
    const parsed = EngineLoginInput.parse(input)

    return this.engines.engineLoginStatus(parsed)
  }

  /**
   * A pairing token for `bun run runner pair <token>`: the user id (so the Worker can route it)
   * and a one-time code that works for 10 minutes.
   */
  @callable()
  async createRunnerPairing(): Promise<{ pairToken: string; expiresAt: number }> {
    return this.account.createRunnerPairing()
  }

  @callable()
  listRunners(): Promise<RunnerSummary[]> {
    return this.account.listRunners()
  }

  /** Sets up the one cloud computer shared by this account's bots. */
  @callable()
  async provisionManagedComputer(): Promise<void> {
    await this.changeComputer(async () => {
      await this.env.RUNNER_HUB.getByName(this.name).provisionManagedComputer()
    }, "managed")
  }

  /** Deletes the cloud machine and clears the bot assignments that used it. */
  @callable()
  async removeManagedComputer(): Promise<void> {
    const removed = await this.changeComputer(
      () => this.removeCloudComputer(),
      "managed",
      "managed",
    )

    if (!removed)
      throw new Error("The cloud computer setup is incomplete. Retry setup before removing it.")
  }

  /** Completes a confirmed runner uninstall delivered by the runner hub's durable retry. */
  async finishRunnerUninstall(input: {
    runnerId: string
    requestId: string
    removed: boolean
  }): Promise<void> {
    const { runnerId, requestId, removed } = RunnerIdInput.extend({
      requestId: z.uuid(),
      removed: z.boolean(),
    }).parse(input)

    if (this.computerChanging) throw new Error("Your computer is already being updated.")

    this.computerChanging = true

    try {
      if (removed) this.sql`UPDATE bots SET runner_id = NULL WHERE runner_id = ${runnerId}`

      const key = `computer-removal:runner:${runnerId}`
      const pending = await this.ctx.storage.get<string>(key)

      if (
        pending === `uninstall:${runnerId}:${requestId}` ||
        (removed && pending?.startsWith(`uninstall:${runnerId}:`))
      ) {
        await this.ctx.storage.delete(key)
      }
    } finally {
      this.computerChanging = false
    }
  }

  /** Renames a paired computer. */
  @callable()
  async renameRunner(input: RenameRunnerInput): Promise<void> {
    const parsed = RenameRunnerInput.parse(input)

    await this.account.renameRunner(parsed)
  }

  /** Forgets a runner; its bots move back to the cloud sandbox. */
  @callable()
  async deleteRunner(input: RunnerIdInput): Promise<void> {
    const parsed = RunnerIdInput.parse(input)

    return this.changeComputer(
      () => this.account.deleteRunner(parsed),
      `runner:${parsed.runnerId}`,
      `delete:${parsed.runnerId}`,
    )
  }

  /**
   * Asks one paired standalone runner to remove its login service, then forgets it only if that
   * machine confirms. Explicit Remove above still forgets a runner without asking it.
   */
  @callable()
  async uninstallRunner(input: RunnerIdInput): Promise<void> {
    const parsed = RunnerIdInput.parse(input)

    const requestId = crypto.randomUUID()
    const refusal = await this.changeComputer(
      () => this.account.uninstallRunner(parsed, requestId),
      `runner:${parsed.runnerId}`,
      `uninstall:${parsed.runnerId}:${requestId}`,
    )

    if (refusal) throw new Error(refusal)
  }

  private recordProductFeature(feature: ProductFeature): void {
    if (!posthogEnabled(this.env)) return

    this.ctx.waitUntil(trackProductFeature(this.env, this.name, feature))
  }

  async listObsidianVaults(): Promise<ObsidianVault[]> {
    return obsidianVaults(this.ctx.storage)
  }

  async obsidianVaultsForBot(input: { botId: number }): Promise<ObsidianVault[]> {
    const { botId } = ObsidianBotInput.parse(input)
    const vaults = obsidianVaults(this.ctx.storage)

    return vaults.filter((vault) => vault.botIds.includes(botId))
  }

  async connectObsidianVault(input: z.infer<typeof ConnectObsidianVault>): Promise<ObsidianVault> {
    const parsed = ConnectObsidianVault.parse(input)
    const runner = this.env.RUNNER_HUB.getByName(this.name)
    const inspected = await runner.obsidian({
      runnerId: parsed.runnerId,
      path: parsed.path,
      action: { kind: "inspect" },
    })
    const path = ProjectPath.parse(inspected)

    return saveObsidianVault(
      this.ctx.storage,
      {
        ...parsed,
        botIds: this.obsidianBots(parsed.botIds),
      },
      path,
    )
  }

  async changeObsidianVault(input: z.infer<typeof ChangeObsidianVault>): Promise<ObsidianVault> {
    const parsed = ChangeObsidianVault.parse(input)

    return changeObsidianVault(this.ctx.storage, {
      ...parsed,
      botIds: this.obsidianBots(parsed.botIds),
    })
  }

  async disconnectObsidianVault(input: { id: number }): Promise<void> {
    const { id } = DisconnectObsidianVault.parse(input)

    disconnectObsidianVault(this.ctx.storage, id)
  }

  private obsidianBots(ids: number[]): number[] {
    if (ids.some((id) => !this.bots.hasBot(id)))
      throw new Error("Choose bots from this Vex account.")

    return [...new Set(ids)]
  }

  /** The user's projects, pinned first; archived ones too (the page hides them). */
  @callable()
  listProjects(): Project[] {
    return this.projects.listProjects()
  }

  /**
   * Adds a folder on a runner as a project. The runner checks it first (an existing folder under
   * the user's home, symlinks resolved) and says whether it is a git repository and on which
   * branch; the project keeps the folder's real path.
   */
  @callable()
  async createProject(input: CreateProjectInput): Promise<Project> {
    const parsed = CreateProjectInput.parse(input)

    const project = await this.projects.createProject(parsed)

    this.recordProductFeature("project_created")

    return project
  }

  /** Renames, pins or archives a project. */
  @callable()
  async updateProject(input: UpdateProjectInput): Promise<Project> {
    const parsed = UpdateProjectInput.parse(input)
    const current = parsed.archived === false ? this.projects.projectFor(parsed.projectId) : null
    const ci = new GitHubCiStore(this.env.DB)

    if (parsed.archived === false && current?.archived)
      await ci.revokeProjectCredentials(this.name, parsed.projectId)

    const project = this.projects.updateProject(parsed)

    if (parsed.archived) await ci.revokeProjectCredentials(this.name, project.id)

    return project
  }

  /** A project's settings: the setup command its new worktrees run, and their branch prefix. */
  @callable()
  setProjectSettings(input: ProjectSettingsInput): Project {
    const parsed = ProjectSettingsInput.parse(input)

    return this.projects.setProjectSettings(parsed)
  }

  /**
   * Adds a Codex or Claude Code bot to a project's team, or takes one off; a bot marked "Only run
   * here" joins only projects on its own computer. A bot taken off stops at its chats' next message
   * there; its chats stay on the project's page.
   */
  @callable()
  async setProjectTeam(input: ProjectTeamInput): Promise<Project> {
    const parsed = ProjectTeamInput.parse(input)

    return this.projects.setProjectTeam(parsed)
  }

  /** A bot's chat was bound to a project (DO RPC from its BotAgent): the bot joins the team. */
  joinProjectTeam(input: { projectId: number; botId: number }): void {
    const parsed = ProjectTeamInput.omit({ member: true }).parse(input)

    return this.projects.joinProjectTeam(parsed)
  }

  /** A chat's link routing keys changed (DO RPC from its BotAgent); none: it follows nothing. */
  setChatLinkKeys(input: ChatLinkKeysInput): void {
    const parsed = ChatLinkKeysInput.parse(input)

    return this.projects.setChatLinkKeys(parsed)
  }

  /** The chats, of any bot, that follow an item an event names (DO RPC from a webhook's BotAgent). */
  linkedChats(input: LinkedChatsInput): LinkedChat[] {
    const parsed = LinkedChatsInput.parse(input)

    return this.projects.linkedChats(parsed)
  }

  /** Forgets a project; its folder stays as it is, and its chats can no longer send. */
  @callable()
  async deleteProject(input: ProjectIdInput): Promise<void> {
    const parsed = ProjectIdInput.parse(input)

    if (this.env.GITHUB_APP_ID) {
      const store = new GitHubAutomationStore(this.env.DB)

      await store.disconnect({ projectId: parsed.projectId, userId: this.name })
    }

    this.projects.deleteProject(parsed)
  }

  /** A runner's folders, for the add-project dialog (`GET /api/v1/runners/:id/dirs`). */
  listRunnerDirs(input: ListDirsInput): Promise<DirListing> {
    const parsed = ListDirsInput.parse(input)

    return this.projects.listRunnerDirs(parsed)
  }

  /**
   * A project's chats across the user's bots, newest first (`GET /api/v1/projects/:id/chats`):
   * the team and every CLI bot on the project's runner are asked for their own, so a bot taken
   * off the team still lists its chats there.
   */
  async projectChats(input: ProjectIdInput): Promise<ProjectChat[]> {
    const parsed = ProjectIdInput.parse(input)

    return this.projects.projectChats(parsed)
  }

  /**
   * "New chat in project": a new chat of one of the user's CLI bots on the project's runner, bound
   * to it. Returns the chat, for the app to open.
   */
  @callable()
  async startProjectChat(
    input: StartProjectChatInput,
  ): Promise<{ botId: number; threadId: number }> {
    const parsed = StartProjectChatInput.parse(input)

    return this.projects.startProjectChat(parsed)
  }

  /** One project for a BotAgent's turn or chat, over DO RPC; null once deleted. */
  projectFor(input: number): Project | null {
    const parsed = ProjectId.parse(input)

    return this.projects.projectFor(parsed)
  }

  /** USER.md: what every bot of this user knows about them. Empty until written. */
  @callable()
  getUserMemory() {
    return this.memory.getUserMemory()
  }

  /** Replaces USER.md as the user (Settings). */
  @callable()
  setUserMemory(input: SetUserMemoryInput): void {
    const parsed = SetUserMemoryInput.parse(input)

    return this.memory.setUserMemory(parsed)
  }

  /**
   * DO RPC from a BotAgent's `user_memory_write` (after the user allowed it): replaces USER.md, with
   * the bot and its turn in the history, so a bot's change never reads as the user's.
   */
  botWriteUserMemory(input: BotUserMemoryInput): void {
    const parsed = BotUserMemoryInput.parse(input)

    return this.memory.botWriteUserMemory(parsed)
  }

  /** USER.md's history: every version, who wrote it and from which chat; newest first. */
  @callable()
  userMemoryHistory(): MemoryRevision[] {
    return this.memory.userMemoryHistory()
  }

  /** Restores a version of USER.md as a new one, unless it changed since the history was read. */
  @callable()
  restoreUserMemory(input: RestoreMemoryInput): void {
    const parsed = RestoreMemoryInput.parse(input)

    return this.memory.restoreUserMemory(parsed)
  }

  /**
   * Compare-and-set save of USER.md: writes only if it is still the version the editor loaded,
   * otherwise returns the newer copy. Read and write run in one synchronous DO turn, so no bot
   * write can land between them.
   */
  writeUserMemory(input: WriteUserMemoryInput) {
    const parsed = WriteUserMemoryInput.parse(input)

    return this.memory.writeUserMemory(parsed)
  }

  @callable()
  listSkills(): Skill[] {
    return this.skills.listSkills()
  }

  /** Adds a skill from a whole `SKILL.md`, or replaces the one with that name (or `id`). */
  @callable()
  saveSkill(input: SaveSkillInput, source: string | null = null): Skill {
    const parsed = SaveSkillInput.parse(input)

    return this.skills.saveSkill(parsed, source)
  }

  /**
   * What a pasted source holds (an npx skills add command, a GitHub repo or link, a site), for the
   * user to read before installing: each skill's SKILL.md, files, what was left out, and whether the
   * library already has it. Nothing is installed or run.
   */
  @callable()
  async previewSkills(input: PreviewSkillsInput): Promise<SkillPreview> {
    const parsed = PreviewSkillsInput.parse(input)

    return this.skills.previewSkills(parsed)
  }

  /**
   * Installs the skills the user ticked, exactly as reviewed: the source is fetched again at the
   * reviewed `version`, and nothing is installed if a skill's digest changed since. `global` gives
   * them to every bot (it never takes a skill away from bots that have it).
   */
  @callable()
  async installSkills(input: InstallSkillsInput): Promise<Skill[]> {
    const parsed = InstallSkillsInput.parse(input)

    return this.skills.installSkills(parsed)
  }

  @callable()
  deleteSkill(input: SkillIdInput): void {
    const parsed = SkillIdInput.parse(input)

    return this.skills.deleteSkill(parsed)
  }

  @callable()
  setSkillGlobal(input: SetSkillGlobalInput): void {
    const parsed = SetSkillGlobalInput.parse(input)

    return this.skills.setSkillGlobal(parsed)
  }

  @callable()
  setBotSkills(input: SetBotSkillsInput): void {
    const parsed = SetBotSkillsInput.parse(input)

    return this.skills.setBotSkills(parsed)
  }

  /** Gives one skill to one bot (a bot saved it). Global skills need no row. DO RPC. */
  giveSkillToBot(botId: number, skillId: number): void {
    return this.skills.giveSkillToBot(botId, skillId)
  }

  /** The skills a bot has this turn: every global one plus its own. DO RPC for the bot's BotAgent. */
  skillsForBot(botId: number): SkillDoc[] {
    return this.skills.skillsForBot(botId)
  }

  /** Registers the current browser. Only the authenticated HTTP route calls this RPC. */
  subscribeWebPush(input: RegisterWebPushInput): void {
    registerWebPush(this.ctx.storage, RegisterWebPushInput.parse(input))
  }

  /** Stops delivery to the browser associated with this session. */
  unsubscribeWebPush(input: UnregisterWebPushInput): void {
    const { endpoint, sessionHash } = UnregisterWebPushInput.parse(input)

    unregisterWebPush(this.ctx.storage, endpoint, sessionHash)
  }

  /** Waits for the test notice drain and returns the delivery counts. */
  @callable()
  async testPush(): Promise<{ sent: number; total: number }> {
    return this.notifications.testPush()
  }

  /**
   * Records one notice and returns; delivery to the user's apps runs in the background (the app
   * decides whether to show it: not while its window is in front, or for a turn's notice, not
   * while that chat is). DO RPC for this user's BotAgents and RoomAgents.
   */
  async notify(input: PushNotice): Promise<void> {
    const parsed = PushNotice.parse(input)

    return this.notifications.notify(parsed)
  }

  /** The user's alert policy: timezone and quiet hours (none until set). */
  @callable()
  notificationSettings(): NotificationSettings {
    return this.notifications.notificationSettings()
  }

  /**
   * Saves the alert policy. Waiting deliveries are looked at again at once, so ending quiet hours
   * early sends what was held.
   */
  @callable()
  setNotificationSettings(input: NotificationSettings): void {
    const parsed = NotificationSettings.parse(input)

    return this.notifications.setNotificationSettings(parsed)
  }

  /** The newest notifications and what happened to each, for Settings → Notifications. */
  @callable()
  notificationHistory(): NotificationRecord[] {
    return this.notifications.notificationHistory()
  }

  /** Sends claimed endpoints independently, then plans the next drain. Expired updates never retry. */
  async drainNotifications(): Promise<void> {
    return this.notifications.drainNotifications()
  }

  /**
   * How much of each subscription CLI's plan is used (Claude Code, Codex), read with the user's
   * sealed sign-in in Vex. Kept for {@link PLAN_USAGE_TTL_MS}; engines without a sign-in are
   * `signed-out`. Vendor errors never throw: they come back as `error`.
   */
  async planUsage(): Promise<PlanUsage[]> {
    return this.engines.planUsage()
  }

  /**
   * Every engine as bots see it, over DO RPC: signed in or keyed, the subscription CLIs' plan
   * windows (a reading up to {@link BOT_PLAN_USAGE_TTL_MS} old), and the failures each is cooling
   * down from. Read by `engine_status` and each turn of a bot with fallbacks.
   */
  async engineStatus(): Promise<EngineStatus[]> {
    return this.engines.engineStatus()
  }

  /** A BotAgent's turn failed on an engine: every bot skips it until the failure's `until`. */
  noteEngineFailure(input: NoteEngineFailureInput): void {
    const parsed = NoteEngineFailureInput.parse(input)

    return this.engines.noteEngineFailure(parsed)
  }

  /** A BotAgent's turn got through on an engine: its failures no longer count. */
  clearEngineFailures(input: ClearEngineFailuresInput): void {
    const parsed = ClearEngineFailuresInput.parse(input)

    return this.engines.clearEngineFailures(parsed)
  }

  /** Connects a remote MCP server for this user. OAuth servers come back with an `authUrl` to visit. */
  @callable()
  async connectMcpServer(input: ConnectMcpServerInput): Promise<McpServerSummary> {
    const parsed = ConnectMcpServerInput.parse(input)

    return this.connectors.connectMcpServer(parsed)
  }

  /** Searches the public MCP Registry for remote servers (unvetted; the UI says so). */
  @callable()
  async searchMcpDirectory(input: SearchMcpDirectoryInput): Promise<McpDirectoryEntry[]> {
    const parsed = SearchMcpDirectoryInput.parse(input)

    return this.connectors.searchMcpDirectory(parsed)
  }

  @callable()
  async disconnectMcpServer(input: DisconnectMcpServerInput): Promise<void> {
    const parsed = DisconnectMcpServerInput.parse(input)

    return this.connectors.disconnectMcpServer(parsed)
  }

  @callable()
  listMcpServers(): McpServerSummary[] {
    return this.connectors.listMcpServers()
  }

  /**
   * The Plugins screen's rows, from this user's Composio session. Empty without a
   * `COMPOSIO_API_KEY`, so the app shows what it showed before plugins existed. A search is
   * answered by Composio, so it finds apps the screen has not read yet.
   */
  @callable()
  async listPlugins(input: ListPluginsInput = {}): Promise<PluginRow[]> {
    const { search } = ListPluginsInputSchema.parse(input)

    return this.plugins.rows(search)
  }

  /** Starts a sign-in for one plugin and returns the hosted page to open. */
  @callable()
  async connectPlugin(input: ConnectPluginInput): Promise<PluginConnectAnswer> {
    const parsed = ConnectPluginInputSchema.parse(input)

    return this.plugins.connectLink(parsed)
  }

  /**
   * Drops this user's connection to one plugin. The toolkit is the only input: the account is read
   * from the user's own session and confirmed with Composio before the delete.
   */
  @callable()
  async disconnectPlugin(input: DisconnectPluginInput): Promise<void> {
    const parsed = DisconnectPluginInputSchema.parse(input)

    return this.plugins.disconnect(parsed)
  }

  /** Records the completion returned by the authenticated Composio verifier. */
  async completePluginLink(
    toolkit: string,
    connectedAccountId: string,
  ): Promise<"web" | "desktop"> {
    return this.plugins.completeLink(toolkit, connectedAccountId)
  }

  /** Replaces the set of MCP servers a bot may use. */
  @callable()
  setBotServers(input: SetBotServersInput): void {
    const parsed = SetBotServersInput.parse(input)

    return this.connectors.setBotServers(parsed)
  }

  /** Switches one tool of an allowed server on or off for a bot. */
  @callable()
  setBotTool(input: SetBotToolInput): void {
    const parsed = SetBotToolInput.parse(input)

    return this.connectors.setBotTool(parsed)
  }

  /**
   * The MCP tool rows a bot may call this turn, as JSON (`ToolDef[]`): their schemas are free-form,
   * so the BotAgent parses them at its edge. DO RPC for the bot's own BotAgent.
   */
  async toolsForBot(botId: number): Promise<string> {
    // A plugin's tools are the session's MCP tools, so the server is attached first — but only for
    // a bot that already holds it, so listing tools never registers a person with Composio.
    await this.plugins.attachedFor(this.connectors.serverIdsOf(botId))

    return this.connectors.toolsForBot(botId)
  }

  /** Names of the MCP servers a bot may use, for `#name` tags in its messages. DO RPC only. */
  serverNamesForBot(botId: number): string[] {
    return this.connectors.serverNamesForBot(botId)
  }

  /** Runs one MCP tool for a bot, after checking the bot may use that server. DO RPC only. */
  async callMcpTool(
    botId: number,
    call: { serverId: string; toolName: string; argsJson: string },
  ): Promise<ToolResultText> {
    if (call.serverId === this.plugins.serverId()) {
      const attached = await this.plugins.attachedFor(this.connectors.serverIdsOf(botId))

      if (!attached) throw new Error("Could not connect to Composio's plugin server.")
    }

    return this.connectors.callMcpTool(botId, call)
  }

  /**
   * MCP sign-in for this hub: tokens sealed with the user's key, and fixed clients for servers
   * without dynamic client registration.
   */
  override createMcpOAuthProvider(callbackUrl: string): AgentMcpOAuthProvider {
    return this.connectors.createMcpOAuthProvider(callbackUrl)
  }

  /**
   * Finishes a fixed-client sign-in from the Worker's shared callback: checks the state, trades
   * the code for tokens and seals them. Throws with a message for the user when it can't.
   */
  async finishGrant(input: { state: string; code: string | null; error: string | null }) {
    return this.connectors.finishGrant(input)
  }

  @callable()
  async setApiKey(input: SetApiKeyInput): Promise<ApiKeySummary> {
    const parsed = SetApiKeyInput.parse(input)

    if (parsed.provider === "claude-auth") throw new Error(CLAUDE_HOSTED_LOGIN_PAUSED)

    return this.credentials.setApiKey(parsed)
  }

  /**
   * Older callers cannot prove which sign-in they refreshed. Refuse without changing the vault.
   * Drain legacy hosted CLI turns and model probes before moving traffic to the checked RPC.
   */
  resealLogin(_input: SetApiKeyInput): void {
    throw new Error("The hosted CLI needs an update before it can save this sign-in. Try again.")
  }

  /** Saves the CLI refresh only if the currently stored key matches the source used at launch. */
  async resealLoginIfCurrent(input: SetApiKeyInput, previousHash: string): Promise<boolean> {
    const parsed = SetApiKeyInput.parse(input)

    if (parsed.provider !== "codex-auth" && parsed.provider !== "claude-auth") return false

    const hash = z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .safeParse(previousHash)

    return hash.success ? this.credentials.resealLogin(parsed, hash.data) : false
  }

  @callable()
  removeApiKey(input: RemoveApiKeyInput): void {
    const parsed = RemoveApiKeyInput.parse(input)

    return this.credentials.removeApiKey(parsed)
  }

  /** Saved browser sign-ins and the bots allowed each; never their cookies. */
  @callable()
  listBrowserSites(): BrowserSite[] {
    return this.browser.listBrowserSites()
  }

  /** Which bots' tabs start signed in to a saved site. */
  @callable()
  setBrowserSiteBots(input: SetBrowserSiteBotsInput): void {
    const parsed = SetBrowserSiteBotsInput.parse(input)

    return this.browser.setBrowserSiteBots(parsed)
  }

  /** Deletes a saved sign-in; tabs already open keep it until they close. */
  @callable()
  forgetBrowserSite(input: ForgetBrowserSiteInput): void {
    const parsed = ForgetBrowserSiteInput.parse(input)

    return this.browser.forgetBrowserSite(parsed)
  }

  /**
   * DO RPC from a BotAgent after the user finished a handoff: saves the tab's sign-in for each
   * site it went through and gives those sites to the bot. Returns the sites saved.
   */
  async saveBrowserSites(input: SaveBrowserSitesInput): Promise<string[]> {
    const parsed = SaveBrowserSitesInput.parse(input)

    return this.browser.saveBrowserSites(parsed)
  }

  /** DO RPC from a BotAgent whose tab is closing: keeps the sites it was given up to date. */
  async refreshBrowserSites(input: RefreshBrowserSitesInput): Promise<void> {
    const parsed = RefreshBrowserSitesInput.parse(input)

    return this.browser.refreshBrowserSites(parsed)
  }

  /** DO RPC from a BotAgent opening a tab: the sign-ins it may use (BrowserProfile JSON), or null. */
  async browserProfile(input: DeleteBotInput): Promise<string | null> {
    const parsed = DeleteBotInput.parse(input)

    return this.browser.browserProfile(parsed)
  }

  @callable()
  listApiKeys(): ApiKeySummary[] {
    return this.credentials.listApiKeys()
  }

  /** Stores the user's own endpoint. Its key is only ever sent to the URL stored with it. */
  @callable()
  async setCustomProvider(input: CustomProviderInput): Promise<CustomProviderSummary> {
    const parsed = CustomProviderInput.parse(input)

    // The key is proved at the user's own URL and nowhere else.
    const refused = await checkCustomKey(parsed.baseUrl, parsed.key)

    if (refused) throw new Error(refused)

    return this.credentials.setCustomProvider(parsed)
  }

  /** The stored endpoint's URL, model and last 4, for the settings page's read route. */
  customProvider(): CustomProviderSummary | null {
    return this.credentials.customProvider()
  }

  @callable()
  removeCustomProvider(): void {
    return this.credentials.removeCustomProvider()
  }

  /**
   * One engine's key for this user's own BotAgents, over DO RPC only, with the URL its key belongs
   * to when the engine is the custom endpoint. Never a browser callable.
   */
  async engineKey(input: EngineKeyProvider): Promise<EngineKey | null> {
    const provider = EngineKeyProvider.parse(input)

    if (provider === CUSTOM_ENGINE_ID) {
      const custom = await this.credentials.customCredential()

      return custom ? { apiKey: custom.apiKey, baseUrl: custom.baseUrl } : null
    }

    const apiKey = await this.credentials.getApiKey(provider)

    if (apiKey === null) return null

    if (provider === "cloudflare-gateway") {
      const gateway = CloudflareGatewayCredential.parse(JSON.parse(apiKey))

      return {
        apiKey: gateway.key,
        baseUrl: cloudflareGatewayBaseUrl(gateway.accountId),
        cloudflareGatewayId: gateway.gatewayId,
        defaultModel: gateway.model,
      }
    }

    return { apiKey }
  }

  /**
   * A CLI turn opened a session, which lists the models for free: keep them. DO RPC for this
   * user's BotAgents.
   */
  noteCliModels(engineId: string, listed: AcpModel[]): void {
    return this.engines.noteCliModels(engineId, listed)
  }

  /** A CLI engine's login, opened for one sandbox call. DO RPC for this user's BotAgents only. */
  async credentialsFor(engineId: string): Promise<AcpCredentials> {
    return this.engines.credentialsFor(engineId)
  }

  /**
   * models.dev facts for one model on one engine (context, inputs, price on that engine), or null
   * when models.dev does not know it. For the chat page's attach button and context ring.
   */
  @callable()
  async modelFacts(input: ModelFactsInput): Promise<ModelFacts | null> {
    const parsed = ModelFactsInput.parse(input)

    return this.engines.modelFacts(parsed)
  }

  /** The models an engine offers, for the bot's model picker, with models.dev facts per model. */
  @callable()
  async listModels(input: ListModelsInput): Promise<ModelInfo[]> {
    const parsed = ListModelsInput.parse(input)

    return this.engines.listModels(parsed)
  }

  /** Whether a bot's Workers AI model can run a chat; null when the stored catalog cannot say. */
  async workersModelSupported(input: WorkersModelInput): Promise<boolean | null> {
    return this.engines.workersModelSupported(WorkersModelInput.parse(input))
  }

  /** The plaintext key, for this user's own BotAgents over DO RPC only; never a browser callable. */
  async getApiKey(provider: ApiKeyProvider): Promise<string | null> {
    return this.credentials.getApiKey(provider)
  }

  /** Checks and re-seals this account's credentials without exposing them. */
  verifyCredentialRotation() {
    return this.credentials.verifyRotation()
  }

  @callable()
  async greetingContext(input: GreetingContextInput): Promise<GreetingContext | null> {
    const parsed = GreetingContextInput.parse(input)

    return this.bots.greetingContext(parsed)
  }

  @callable()
  async previewBotAvatar(input: PreviewBotAvatarInput): Promise<{
    avatar: OrbLook
    source: AvatarSource
  }> {
    const parsed = PreviewBotAvatarInput.parse(input)

    return this.bots.previewBotAvatar(parsed)
  }

  @callable()
  async createBot(input: CreateBotInput): Promise<Bot> {
    const parsed = CreateBotInput.parse(input)
    const create = async () => {
      const bot = await this.createPlacedBot(parsed)

      this.recordProductFeature("bot_created")

      return bot
    }

    if (!parsed.computer) return create()

    const target =
      parsed.computer.kind === "cloud" ? "managed" : `runner:${parsed.computer.runnerId}`

    return this.changeComputer(create, target)
  }

  private async createPlacedBot(parsed: CreateBotInput): Promise<Bot> {
    const computer = parsed.computer

    let runnerId: string | null = null

    if (computer) {
      const hub = this.env.RUNNER_HUB.getByName(this.name)

      if (computer.kind === "cloud") {
        runnerId = await hub.provisionManagedComputer()
      } else {
        const runners = await hub.listRunners()
        const selected = runners.find((runner) => runner.id === computer.runnerId)

        if (!selected || selected.outdated || !selected.engines.includes(computer.engineId)) {
          throw new Error("Choose a paired computer that supports this engine.")
        }

        runnerId = selected.id
      }
    }

    return this.bots.createBot(parsed, runnerId)
  }

  /** Drafts a bot's role from the user's rough notes ("Write with AI"), on Workers AI. */
  @callable()
  async draftRole(input: DraftRoleInput): Promise<string> {
    const parsed = DraftRoleInput.parse(input)

    return this.bots.draftRole(parsed)
  }

  @callable()
  listBots(): Bot[] {
    return this.bots.listBots()
  }

  /** Patches a bot. Switching engine without a model resets the model to that engine's default. */
  @callable()
  async updateBot(input: UpdateBotInput): Promise<Bot> {
    const parsed = UpdateBotInput.parse(input)

    if (!parsed.runnerId) return this.bots.updateBot(parsed)

    return this.changeComputer(async () => {
      const runners = await this.account.listRunners()
      const selected = runners.find((runner) => runner.id === parsed.runnerId)

      if (!selected) throw new Error("Choose a paired computer.")

      return this.bots.updateBot(parsed)
    }, `runner:${parsed.runnerId}`)
  }

  @callable()
  async deleteBot(input: DeleteBotInput): Promise<void> {
    const parsed = DeleteBotInput.parse(input)

    return this.bots.deleteBot(parsed)
  }

  /** The gallery: built-in templates, then everything published on this instance (newest first). */
  @callable()
  async listTemplates(): Promise<TemplateListing[]> {
    return this.templates.listTemplates()
  }

  /**
   * Adds a bot from a template through `createBot`: gives it the template's skills (reusing a
   * library skill of the same name), the required MCP servers the user has connected, its starter
   * prompts and its routines, created paused. Reports the servers still to connect.
   */
  @callable()
  async installTemplate(input: InstallTemplateInput): Promise<InstallTemplateResult> {
    const parsed = InstallTemplateInput.parse(input)

    const installation = await this.templates.installTemplate(parsed)

    this.recordProductFeature("template_installed")

    return installation
  }

  /**
   * Publishes one of the user's bots as a template for everyone on this instance, or updates the
   * earlier publish of that bot. Snapshots role, look, engine, its own skills' text, the directory
   * ids of its MCP servers and its routines; memory, chats, webhooks, keys and tokens stay behind.
   */
  @callable()
  async publishTemplate(input: PublishTemplateInput): Promise<TemplateListing> {
    const parsed = PublishTemplateInput.parse(input)

    return this.templates.publishTemplate(parsed)
  }

  /** The template the user published from this bot, or null. */
  @callable()
  async templateOfBot(input: BotTemplateInput): Promise<TemplateListing | null> {
    const parsed = BotTemplateInput.parse(input)

    return this.templates.templateOfBot(parsed)
  }

  /** Takes a published template out of the gallery. Only its creator can. */
  @callable()
  async unpublishTemplate(input: TemplateIdInput): Promise<void> {
    const parsed = TemplateIdInput.parse(input)

    return this.templates.unpublishTemplate(parsed)
  }

  /** Open commitments plus the most recent closed ones, independent of the inbox's seen and done marks. */
  @callable()
  listCommitments(): Commitment[] {
    return this.commitments.listCommitments()
  }

  /** Last 100 lifecycle changes for a commitment belonging to this user. */
  @callable()
  commitmentHistory(input: { id: string }): CommitmentEvent[] {
    const parsed = CommitmentIdInput.parse(input)

    return this.commitments.commitmentHistory(parsed)
  }

  /** User controls never pretend a chat dismissal resolved an obligation. */
  @callable()
  changeCommitment(input: ChangeCommitmentInput): Commitment {
    const parsed = ChangeCommitmentInput.parse(input)

    return this.commitments.changeCommitment(parsed)
  }

  /** DO-only tool entry. Identity is set by BotAgent after the normal rule/approval check. */
  async botCommitment(input: BotCommitmentInput): Promise<string> {
    const parsed = BotCommitmentInput.parse(input)

    return this.commitments.botCommitment(parsed)
  }

  /** Every open or snoozed Desk card, then the newest closed ones. */
  @callable()
  desk(): DeskCard[] {
    return this.deskModule.desk()
  }

  /**
   * DO RPC from a BotAgent's `desk_post` (after its rules): stores the card, pushes it when it
   * offers actions, and tells every page. Returns the tool's output for the model.
   */
  async botDeskPost(input: BotDeskPostInput): Promise<{ ok: boolean; output: string }> {
    const parsed = BotDeskPostInput.parse(input)

    return this.deskModule.botDeskPost(parsed)
  }

  /**
   * The user tapped a card's action: closes the card once, then starts the action as a turn in
   * the card's chat, allowing the action's tool once there. Reopens the card if the bot fails.
   */
  @callable()
  async actOnDeskCard(
    input: ActOnDeskCardInput,
  ): Promise<{ botId: number; threadId: number; turnId: number | null }> {
    const parsed = ActOnDeskCardInput.parse(input)

    return this.deskModule.actOnDeskCard(parsed)
  }

  /** Dismisses a card, or snoozes it (the hub wakes at the snooze's end to show it again). */
  @callable()
  async updateDeskCard(input: UpdateDeskCardInput): Promise<void> {
    const parsed = UpdateDeskCardInput.parse(input)

    return this.deskModule.updateDeskCard(parsed)
  }

  /** Scheduled at a snooze's end: pages show the card again. */
  wakeDesk(): void {
    return this.deskModule.wakeDesk()
  }

  /** The user's check settings for a commitment (instructions, schedule, paused). */
  @callable()
  setCommitmentChecks(input: SetCommitmentChecksInput): Commitment {
    const parsed = SetCommitmentChecksInput.parse(input)

    return this.commitments.setCommitmentChecks(parsed)
  }

  /**
   * The user's edit of a commitment: title and condition, its own quiet hours, or another bot
   * taking it over. The responsible bot's chat for it is made (takeover) or renamed (new title)
   * first, so the new revision points at a chat that exists.
   */
  @callable()
  async editCommitment(input: EditCommitmentInput): Promise<Commitment> {
    const parsed = EditCommitmentInput.parse(input)

    return this.commitments.editCommitment(parsed)
  }

  /** Holds a commitment's alerts until a time, or clears the snooze. */
  @callable()
  snoozeCommitment(input: SnoozeCommitmentInput): Commitment {
    const parsed = SnoozeCommitmentInput.parse(input)

    return this.commitments.snoozeCommitment(parsed)
  }

  /** Runs a check now, on the revision the user saw; a check already running is reused. */
  @callable()
  checkCommitmentNow(input: CheckCommitmentNowInput): void {
    const parsed = CheckCommitmentNowInput.parse(input)

    return this.commitments.checkCommitmentNow(parsed)
  }

  /** A commitment's checks, newest first, for its detail view. */
  @callable()
  commitmentChecks(input: { id: string }): CommitmentCheck[] {
    const parsed = CommitmentIdInput.parse(input)

    return this.commitments.commitmentChecks(parsed)
  }

  /**
   * Scheduled (and after Check now): runs every check that is due, each on its responsible bot,
   * and applies what they report. A check whose bot did not answer stays leased and is retried.
   */
  async runCommitmentChecks(): Promise<void> {
    return this.commitments.runCommitmentChecks()
  }

  /**
   * Everything across the user's bots that needs them, is running, or finished unseen, as the
   * user left it (pinned, snoozed, done). Bots push their part on every change (`setBotInbox`);
   * a bot not heard from since this hub started is asked once.
   */
  @callable()
  async inbox(): Promise<InboxEntry[]> {
    return this.inboxModule.inbox()
  }

  /** The setup changed outside the browser (Vector): every open page refetches it. DO RPC only. */
  announceSetupChange(): void {
    return this.inboxModule.announceSetupChange()
  }

  /**
   * A bot's inbox changed (DO RPC from its BotAgent): store it and tell every open page. A chat
   * that just stopped working keeps its working item for `WORKING_GRACE_MS`.
   */
  setBotInbox(botId: number, items: InboxItem[]): void {
    return this.inboxModule.setBotInbox(botId, items)
  }

  /**
   * Pins, unpins, snoozes or marks done one chat in the inbox, and returns its state before, so
   * the browser can undo with `restoreInboxThread`.
   */
  @callable()
  async updateInboxThread(input: UpdateInboxThreadInput): Promise<InboxThreadState | null> {
    const parsed = UpdateInboxThreadInput.parse(input)

    return this.inboxModule.updateInboxThread(parsed)
  }

  /** Puts one chat's inbox state back exactly as given (Undo); null clears it. */
  @callable()
  async restoreInboxThread(input: RestoreInboxThreadInput): Promise<void> {
    const parsed = RestoreInboxThreadInput.parse(input)

    return this.inboxModule.restoreInboxThread(parsed)
  }

  /** A snooze ran out (scheduled by `writeInboxThread`): show those chats again. */
  async wakeInbox(): Promise<void> {
    return this.inboxModule.wakeInbox()
  }

  @callable()
  listRooms(): Room[] {
    return this.rooms.listRooms()
  }

  @callable()
  createRoom(input: CreateRoomInput): Room {
    const parsed = CreateRoomInput.parse(input)

    const room = this.rooms.createRoom(parsed)

    this.recordProductFeature("room_created")

    return room
  }

  @callable()
  updateRoom(input: UpdateRoomInput): Room {
    const parsed = UpdateRoomInput.parse(input)

    return this.rooms.updateRoom(parsed)
  }

  /** Deletes the room and its log. The members' "Room · …" chats stay with each bot. */
  @callable()
  async deleteRoom(input: RoomIdInput): Promise<void> {
    const parsed = RoomIdInput.parse(input)

    return this.rooms.deleteRoom(parsed)
  }

  /**
   * Whether this user has the room, over DO RPC. The Worker asks before reaching a RoomAgent by
   * name, so an unknown or deleted room id never wakes an empty object that writes storage.
   */
  hasRoom(input: number): boolean {
    const parsed = RoomId.parse(input)

    return this.rooms.hasRoom(parsed)
  }

  /** For the room's RoomAgent over DO RPC. */
  getRoom(roomId: number): Room | null {
    return this.rooms.getRoom(roomId)
  }

  /**
   * Whether this user has the bot, over DO RPC. The Worker asks before reaching a BotAgent by
   * name, so an unknown or deleted bot id never wakes an empty object that writes storage.
   */
  hasBot(input: number): boolean {
    const parsed = BotId.parse(input)

    return this.bots.hasBot(parsed)
  }

  /** For the bot's own BotAgent over DO RPC; browsers use `listBots`. */
  getBot(botId: number): Bot | null {
    return this.bots.getBot(botId)
  }

  private broadcastPermissionsChanged(): void {
    const message: PermissionsChangedMessage = { type: "permissions-changed" }

    this.broadcast(JSON.stringify(message))
  }

  /** Plain-English standing permissions saved by the user for the whole team or one bot. */
  @callable()
  listStandingPermissions(): StandingPermission[] {
    return standingPermissionsOf(this.ctx.storage)
  }

  /**
   * Adds a team-wide (the default) or bot-specific standing permission and refreshes open tabs.
   * Throws in plain words when the rule's wording binds to no action the gate can check, because a
   * rule it cannot match would be a permission the person believes they have and does not.
   */
  @callable()
  async addStandingPermission(input: AddStandingPermissionInput): Promise<StandingPermission> {
    const parsed = AddStandingPermissionInput.parse(input)
    const saved = saveStandingPermission(
      this.ctx.storage,
      parsed,
      Date.now(),
      await this.ruleToolsFor(parsed.botId),
    )

    this.broadcastPermissionsChanged()

    return saved
  }

  /** The tools a saved rule may be bound to, for the scope it was saved in. */
  private ruleToolsFor(botId: number | null): Promise<ToolDef[]> {
    return collectRuleTools(botId, {
      listBots: () => this.listBots(),
      ownToolsOf: (id) => this.ownToolsOf(id),
    })
  }

  // A bot whose servers cannot be read still binds rules to its built-ins: a rule about a tool that
  // is briefly unreachable is refused in words, not saved as prose.
  private async ownToolsOf(botId: number): Promise<ToolDef[]> {
    return this.toolsForBot(botId)
      .then((json) => ToolDef.array().parse(JSON.parse(json)))
      .catch(() => [])
  }

  /** Toggles, rewords, or flips the effect of an existing standing permission. */
  @callable()
  async updateStandingPermission(
    input: UpdateStandingPermissionInput,
  ): Promise<StandingPermission> {
    const parsed = UpdateStandingPermissionInput.parse(input)
    const existing = standingPermissionsOf(this.ctx.storage).find((rule) => rule.id === parsed.id)
    const tools = await this.ruleToolsFor(existing?.botId ?? null)
    const updated = updateStandingPermission(this.ctx.storage, parsed, Date.now(), tools)

    if (!updated) throw new Error("No such standing permission")

    this.broadcastPermissionsChanged()

    return updated
  }

  /** Deletes a standing permission permanently. */
  @callable()
  deleteStandingPermission(input: DeleteStandingPermissionInput): void {
    const { id } = DeleteStandingPermissionInput.parse(input)

    if (deleteStandingPermission(this.ctx.storage, id)) {
      this.broadcastPermissionsChanged()
    }
  }

  /** Enabled standing rules that apply to one bot (team-wide plus its own), over DO RPC. */
  standingPermissionsForBot(botId: number): StandingPermission[] {
    return standingPermissionsOf(this.ctx.storage, BotId.parse(botId))
  }

  /** Applies a standing rule grant or revocation parsed from a chat message, over DO RPC. */
  async applyStandingRuleDraft(input: {
    botId: number
    draft: StandingRuleDraft
  }): Promise<AppliedStandingRule> {
    const botId = BotId.parse(input.botId)
    const draft = StandingRuleDraft.parse(input.draft)
    const bots = this.listBots()

    const namedTarget = draft.botName
      ? bots.find((candidate) => candidate.name.toLowerCase() === draft.botName?.toLowerCase())
      : undefined
    const targetBotId = draft.scope === "bot" ? (namedTarget?.id ?? botId) : null
    const scope = targetBotId === null ? "team" : "bot"

    const tools = await this.ruleToolsFor(targetBotId)

    if (draft.action === "revoke") {
      // A revocation names the same thing the rule did: one tool, one target, or a category.
      const binding = bindStandingRule(draft.policy, { effect: "allow", tools })
      const revoked = revokeMatchingStandingAllow(this.ctx.storage, {
        botId: targetBotId ?? botId,
        category: draft.category,
        toolPattern: binding.ok ? binding.toolPattern : null,
        targetGlobs: binding.ok ? binding.targetGlobs : [],
      })

      if (revoked.length > 0) this.broadcastPermissionsChanged()

      return { saved: null, revoked, note: revocationNote(revoked, draft.category), refused: null }
    }

    let saved: StandingPermission

    try {
      saved = saveStandingPermission(
        this.ctx.storage,
        {
          scope,
          botId: targetBotId,
          effect: draft.effect,
          policy: draft.policy,
          source: "conversation",
        },
        Date.now(),
        tools,
      )
    } catch (cause) {
      // The rule cannot be bound, so it is not saved and the chat says why in the same words.
      const refused = errorMessage(cause, "The rule could not be saved.")

      return { saved: null, revoked: [], refused, note: `[Rule not saved: ${refused}]` }
    }

    this.broadcastPermissionsChanged()

    const who = scope === "team" ? "everyone on the team" : (namedTarget?.name ?? "this assistant")
    const kindLabel = draft.effect === "deny" ? "never allow" : "allow"

    return {
      saved,
      revoked: [],
      refused: null,
      note: `[Standing permission saved for ${who} (${kindLabel}): "${saved.policy}". Acknowledge this briefly in your reply.]`,
    }
  }
}
