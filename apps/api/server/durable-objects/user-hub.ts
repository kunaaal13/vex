import { deleteOrphanUploads } from "@vex/attachments/cleanup"
import { botAgentName, roomAgentName } from "@vex/auth/access"
import { nameOf, roleOf } from "@vex/auth/invites"
import { isDisabled, listPeople, setLimit } from "@vex/auth/usage"
import {
  BrowserProfile,
  EMPTY_PROFILE,
  mergeProfiles,
  pickSites,
  tidyProfile,
} from "@vex/browser/browser-profile"
import { dropBotLinkKeys, linkedChats, setChatLinkKeys } from "@vex/chat/chat-link-index"
import { deskRunText } from "@vex/chat/desk"
import {
  deleteBotDeskCards,
  dismissDeskCard,
  getDeskCard,
  listDeskCards,
  markActed,
  nextSnoozeEnd,
  postDeskCard,
  reopenDeskCard,
  setActedTurn,
  snoozeDeskCard,
} from "@vex/chat/desk-store"
import { engineCandidates } from "@vex/chat/engine-fallback"
import {
  clearEngineFailures,
  engineFailures,
  noteEngineFailure,
} from "@vex/chat/engine-fallback-store"
import {
  applyInboxStates,
  endedWork,
  inboxThreadKey,
  nextInboxThreadState,
  WORKING_GRACE_MS,
  withHeldWork,
  wokenThreads,
} from "@vex/chat/inbox-lifecycle"
import {
  checkHistory,
  claimCheck,
  dueChecks,
  finishCheck,
  nextCheckDue,
  editCommitment,
  setCommitmentChecks,
  skipCheck,
  snoozeCommitment,
} from "@vex/commitments/check-store"
import { checkRefusal } from "@vex/commitments/checks"
import { commitmentNoticeCurrent, commitmentNoticeNeeded } from "@vex/commitments/lifecycle"
import {
  commitmentHistory,
  createCommitment,
  findCommitment,
  getCommitment,
  listCommitments,
  pruneCommitmentCommands,
  updateCommitment,
} from "@vex/commitments/store"
import { applyMigrations } from "@vex/database/durable-migrations"
import {
  ApiKeyRow,
  BrowserSiteRow,
  type CommitmentCheckRow,
  BotRow,
  InboxThreadRow,
  RoomRow,
  SkillRow,
  toBot,
  toInboxThreadState,
  toSkill,
  USER_HUB_MIGRATIONS,
} from "@vex/database/user-hub"
import type { AcpModel } from "@vex/engines/acp-client"
import type { AcpCredentials } from "@vex/engines/acp-profiles"
import { DEFAULT_ENGINE, ENGINES, type EngineProfile, engineById } from "@vex/engines/catalog"
import type { LoginPrompt } from "@vex/engines/cli-login"
import { classifyGreetingContext } from "@vex/engines/greeting-context"
import { modelFacts, withFacts } from "@vex/engines/model-facts"
import { listModels } from "@vex/engines/model-lists"
import { loadModelsDev } from "@vex/engines/models-dev"
import { chooseOrb } from "@vex/engines/orb-choice"
import { readClaudeUsage, readCodexUsage } from "@vex/engines/plan-usage-fetch"
import { generateRole } from "@vex/engines/role-gen"
import { cleanRole, rolePrompt } from "@vex/engines/role-prompts"
import {
  avatarSourceFor,
  budgetPermits,
  previewGate,
  resolveTypeSafeKey,
} from "@vex/engines/typesafe-key"
import {
  claimNotices,
  deferNotice,
  enqueueNotice,
  finishNotice,
  nextNoticeDue,
  type NoticeDelivery,
  noticeSummary,
  notificationRecords,
  pruneNotices,
} from "@vex/notify/outbox"
import {
  deliveryAction,
  type DeliveryOutcome,
  deliveryTiming,
  drainPlan,
  nextDrainAt,
  parseQuietHours,
} from "@vex/notify/outbox-policy"
import {
  commitmentNotice,
  commitmentNoticeReason,
  deskNotice,
  noticeBotId,
  PushNotice,
  testNotice,
} from "@vex/notify/push-messages"
import { botRunsAt, placeRefusal } from "@vex/projects/bot-place"
import { folderName } from "@vex/projects/project-path"
import {
  deleteProject,
  insertProject,
  listProjects,
  projectById,
  dropBotFromTeams,
  saveProjectSettings,
  saveProjectTeam,
  updateProject,
} from "@vex/projects/project-store"
import { onTeam, withoutTeamMember, withTeamMember } from "@vex/projects/project-team"
import { branchPrefixFor, branchPrefixProblem } from "@vex/projects/worktree-names"
import {
  ORB_TAKEN_MESSAGE,
  NO_ORBS_MESSAGE,
  type AvatarSource,
  type BotLook,
  type OrbLook,
  VECTOR_ORB,
  orbIsTaken,
  parseBotLook,
  pickOrb,
  pickTemplateOrb,
  sameLook,
} from "@vex/protocol/bot-avatars"
import { ChatLinkKeysInput, type LinkedChat, LinkedChatsInput } from "@vex/protocol/chat-links"
import {
  BotCommitmentInput,
  ChangeCommitmentInput,
  CheckCommitmentNowInput,
  CommitmentIdInput,
  type Commitment,
  type CommitmentCheck,
  type CommitmentEvent,
  type CommitmentReport,
  type CommitmentsMessage,
  EditCommitmentInput,
  SetCommitmentChecksInput,
  SnoozeCommitmentInput,
} from "@vex/protocol/commitments"
import {
  ActOnDeskCardInput,
  BotDeskPostInput,
  type DeskCard,
  type DeskMessage,
  UpdateDeskCardInput,
} from "@vex/protocol/desk"
import {
  ClearEngineFailuresInput,
  type EngineStatus,
  NoteEngineFailureInput,
} from "@vex/protocol/engine-status"
import { BOT_PAUSED_NOTE, BotId, type Person } from "@vex/protocol/hub-socket"
import {
  SetPersonLimitInput,
  type SetupChangedMessage,
  type ApiKeyProvider,
  type ApiKeySummary,
  type Bot,
  ConnectMcpServerInput,
  CreateBotInput,
  PreviewBotAvatarInput,
  GREETING_JEV_ENABLED,
  type GreetingContext,
  GreetingContextInput,
  DisconnectMcpServerInput,
  EngineLoginInput,
  SubmitEngineLoginInput,
  type McpDirectoryEntry,
  type McpDirectorySkills,
  SearchMcpDirectoryInput,
  type EngineLoginStatus,
  type McpServerSummary,
  SetBotServersInput,
  SetBotToolInput,
  SetBotSkillsInput,
  SetUserMemoryInput,
  WriteUserMemoryInput,
  SetSkillGlobalInput,
  SaveSkillInput,
  InstallSkillsInput,
  PreviewSkillsInput,
  type SkillPreview,
  SkillIdInput,
  type Skill,
  mcpToolKey,
  ListModelsInput,
  type ModelFacts,
  ModelFactsInput,
  ModelInfo,
  DeleteBotInput,
  DraftRoleInput,
  RemoveApiKeyInput,
  SetApiKeyInput,
  SetBrowserSiteBotsInput,
  ForgetBrowserSiteInput,
  SaveBrowserSitesInput,
  RefreshBrowserSitesInput,
  type BrowserSite,
  UpdateBotInput,
} from "@vex/protocol/hub-socket"
import {
  type InboxEntry,
  type InboxItem,
  type InboxMessage,
  type InboxThreadState,
  RestoreInboxThreadInput,
  UpdateInboxThreadInput,
} from "@vex/protocol/inbox"
import {
  BotUserMemoryInput,
  type MemoryAuthor,
  type MemoryRevision,
  RestoreMemoryInput,
} from "@vex/protocol/memory-history"
import {
  type NotificationMessage,
  type NotificationRecord,
  NotificationSettings,
} from "@vex/protocol/notifications"
import type { PlanUsage } from "@vex/protocol/plan-usage"
import {
  CreateProjectInput,
  type DirListing,
  ListDirsInput,
  type Project,
  ProjectId,
  type ProjectChat,
  ProjectIdInput,
  ProjectSettingsInput,
  ProjectTeamInput,
  StartProjectChatInput,
  UpdateProjectInput,
} from "@vex/protocol/projects"
import {
  CreateRoomInput,
  type Room,
  RoomId,
  RoomIdInput,
  UpdateRoomInput,
} from "@vex/protocol/rooms"
import { RunnerEngine, RunnerIdInput, type RunnerSummary } from "@vex/protocol/runner"
import type { ToolDef } from "@vex/protocol/tool-catalog"
import { isTimezone } from "@vex/routines/schedule"
import { errorMessage } from "@vex/shared/errors"
import {
  hasKey,
  isNonEmptyString,
  isNumber,
  isObject,
  isString,
  isUndefined,
} from "@vex/shared/guards"
import { BUNDLED_SKILLS } from "@vex/skills/bundled-skills"
import type { FoundSkill } from "@vex/skills/skill-bundle"
import { fetchSkillBundle } from "@vex/skills/skill-fetch"
import { parseSkillMd, type SkillDoc, toSkillMd } from "@vex/skills/skill-md"
import { parseSkillRef } from "@vex/skills/skill-ref"
import { BUILTIN_TEMPLATES, builtinTemplate } from "@vex/templates/builtin-templates"
import {
  type BotTemplate,
  BotTemplateInput,
  InstallTemplateInput,
  type InstallTemplateResult,
  PublishTemplateInput,
  TemplateIdInput,
  type TemplateListing,
} from "@vex/templates/template-schema"
import {
  snapshotTemplate,
  templateServers,
  templateSkillDocs,
  toListing,
} from "@vex/templates/template-snapshot"
import {
  creatorName,
  listPublishedTemplates,
  type PublishedTemplate,
  publishedTemplate,
  savePublishedTemplate,
  templateOfBot,
  unpublishTemplate,
} from "@vex/templates/template-store"
import { USER_MEMORY_FILE } from "@vex/tools/builtin-catalog"
import { type McpToolListing, mcpToolDefs } from "@vex/tools/mcp-catalog"
import { FEATURED_MCP_SERVERS, MCP_REGISTRY_URL, registryEntries } from "@vex/tools/mcp-directory"
import {
  exchangeCode,
  GrantRefusedError,
  GrantTokens,
  pkceChallenge,
  randomToken,
  refreshGrant,
} from "@vex/tools/mcp-fixed-grants"
import {
  authorizationUrl,
  callbackOwnerKey,
  FIXED_CLIENT_CALLBACK_PATH,
  ISSUER_SETUP,
  type OAuthClientCredentials,
  OAuthClientIssuer,
  parseSignInState,
  REFRESH_MARGIN_MS,
  SIGN_IN_WINDOW_MS,
} from "@vex/tools/mcp-oauth-clients"
import { SealedMcpOAuthProvider } from "@vex/tools/mcp-oauth-provider"
import { mcpResultText, type ToolResultText } from "@vex/tools/mcp-results"
import {
  botAuthor,
  memoryRevisions,
  recordMemoryRevision,
  restoreTarget,
  USER_AUTHOR,
} from "@vex/tools/memory-history"
import {
  NATIVE_CONNECTORS,
  NativeConnectorId,
  nativeConnectorOf,
  nativeUrl,
} from "@vex/tools/native-connectors"
import { runNativeTool } from "@vex/tools/native-tools"
import { openWithAny, seal } from "@vex/vault/sealing"
import { deriveUserKey } from "@vex/vault/user-key"
import { VECTOR_AVATAR, VECTOR_FREE_MODEL, VECTOR_NAME, VECTOR_STARTERS } from "@vex/vector/role"
import { usualEngine } from "@vex/vector/snapshot"
import {
  type AddMcpServerOptions,
  Agent,
  type AgentMcpOAuthProvider,
  callable,
  getAgentByName,
} from "agents"

import { cancelOrphanSchedules } from "./schedules"

/** One per user (instance name = userId). Owns the bots roster. */
/** One connected server, remote or native, as the hub reports it. */
interface ConnectorServer {
  name: string
  url: string
  state: string
  authUrl: string | null
  error: string | null
}

/** The daily upload sweep: 04:17 UTC, off the hour so it never lines up with other work. */
const UPLOAD_SWEEP_CRON = "17 4 * * *"

/** The pre-send card recheck gives up well inside a delivery's 60-second lease. */
const CARD_RECHECK_TIMEOUT_MS = 10_000

/** How old a saved model list may get before it is refreshed in the background. */
const MODEL_LIST_TTL_MS = 6 * 60 * 60_000

/** Engines a gallery bot may start on when the user has no bots yet, best first. */
const INSTALL_ENGINE_ORDER = ["claude-code", "codex", "anthropic", "openai", "google", "openrouter"]

/** The engine a gallery bot starts on, and its model when another bot already uses that engine. */
interface InstalledEngine {
  engineId: string
  model?: string
}

/** A SKILL.md's instructions without its frontmatter (the whole text if it does not parse). */
function skillBody(markdown: string): string {
  const parsed = parseSkillMd(markdown)

  return parsed.ok ? parsed.skill.body : markdown
}

/** Forwards a Jev client log line with a tag. The client redacts keys before it calls this. */
function jevLog(line: string): void {
  console.warn(`[jev] ${line}`)
}

/** A short, key-free diagnostic from a caught TypeSafe error: code, status, validation paths only. */
function jevFailure(cause: unknown): string {
  const parts: string[] = [
    `code=${isObject(cause) && isString(cause.code) ? cause.code : "unknown"}`,
  ]

  if (isObject(cause) && isNumber(cause.status)) parts.push(`status=${cause.status}`)

  // A validation detail embeds the upstream answer values after the paths. Log only the paths:
  // they name which answer failed without echoing a bot's name, role or any response text.
  if (isObject(cause) && cause.code === "validation" && isString(cause.detail)) {
    const paths = /invalid answers at \[([^\]]*)\]/.exec(cause.detail)?.[1]

    if (paths) parts.push(`paths=${paths}`)
  }

  return parts.join(" ")
}

/** Whether the library has a found skill: not at all, with the same files, or another version. */
function libraryStatus(
  existing: Skill | undefined,
  digest: string,
): "new" | "installed" | "changed" {
  if (!existing) return "new"

  return existing.digest === digest ? "installed" : "changed"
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

/** How long a plan usage read is reused. */
const PLAN_USAGE_TTL_MS = 2 * 60_000

/** How old a plan reading bots may act on (`engine_status`, the fallback's window check). */
const BOT_PLAN_USAGE_TTL_MS = 10 * 60_000

/** Platform-funded Jev previews, per user per UTC day. */
const PLATFORM_PREVIEW_LIMIT = 60

/** The outbox's one delivery per notice: the user's open apps, over the hub socket. */
const APPS_ENDPOINT = "apps"

export class UserHub extends Agent<Env> {
  private userKey: Promise<CryptoKey> | undefined
  /** Each bot's latest inbox items, as the bots last pushed them. In memory only. */
  private readonly inboxes = new Map<number, InboxItem[]>()
  /** Working items whose chat just stopped, shown until `until` (see `WORKING_GRACE_MS`). In memory only. */
  private readonly heldWork = new Map<string, { item: InboxItem; until: number }>()

  /** Provider model lists change rarely; ask at most every 10 minutes per engine. */
  /** Engines whose model list is being refreshed right now, so a refresh never runs twice. */
  private readonly refreshing = new Set<string>()

  /** Plan usage read lately, so the sidebar's polling never reaches the vendors more than this. */
  private planUsageCache: { at: number; usage: PlanUsage[] } | null = null

  override async fetch(request: Request): Promise<Response> {
    await this.lifecycle.start()

    return this.ctx.blockConcurrencyWhile(async () => {
      if (await isDisabled(this.env.DB, this.name))
        return new Response("Unauthorized", { status: 401 })

      const response = await super.fetch(request)

      if (!(await isDisabled(this.env.DB, this.name))) return response

      for (const connection of this.getConnections()) connection.close(1008, "Account disabled")

      return new Response("Unauthorized", { status: 401 })
    })
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.lifecycle.start()

    if (await isDisabled(this.env.DB, this.name)) {
      socket.close(1008, "Account disabled")

      return
    }

    await this.lifecycle.webSocketMessage(socket, message)
  }

  /** Closes all open account sockets after the owner disables the account. */
  async disconnectAccount(): Promise<void> {
    await this.lifecycle.start()

    for (const connection of this.getConnections()) connection.close(1008, "Account disabled")

    const bots = this.listBots()
    const rooms = this.listRooms()

    await Promise.all([
      this.env.RUNNER_HUB.getByName(this.name).disconnectAccount(),
      ...bots.map(async (bot) => {
        const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, bot.id))

        await agent.disconnectAccount()
      }),
      ...rooms.map(async (room) => {
        const agent = await getAgentByName(this.env.ROOM_AGENT, roomAgentName(this.name, room.id))

        await agent.disconnectAccount()
      }),
    ])
  }

  /** Servers whose vendor skills were already looked at since this hub started. In memory only. */
  private readonly skillsChecked = new Set<string>()

  override onStart(): void {
    applyMigrations(this.ctx.storage, USER_HUB_MIGRATIONS)
    this.seedSkills()
    this.ensureVector()
    this.assignLegacyOrbs()
    this.ctx.waitUntil(this.resealOld())
    this.ctx.waitUntil(this.scheduleUploadSweep())
    // Also retires the every-minute drain cron older hubs scheduled (see `drainPlan`).
    this.ctx.waitUntil(this.planNotificationDrain(false))
    this.ctx.waitUntil(this.planChecks())
    this.ctx.waitUntil(cancelOrphanSchedules(this))

    // MCP OAuth lands on /agents/user-hub/<userId>/callback, then on a page that reopens the
    // desktop app (the SDK adds `?error=` on failure).
    this.mcp.configureOAuthCallback({
      successRedirect: `${this.env.BETTER_AUTH_URL}/server-connected`,
      errorRedirect: `${this.env.BETTER_AUTH_URL}/server-connected`,
    })
    this.mcp.onServerStateChanged(() => this.ctx.waitUntil(this.installServerSkills()))
  }

  // ── People (owner and admins) ─────────────────────────────────────────

  /** Throws unless this hub's user is the owner or an admin of the instance. */
  private async requireAdmin(): Promise<void> {
    const role = await roleOf(this.env.DB, this.name)

    if (role !== "owner" && role !== "admin")
      throw new Error("Only the owner or an admin can do that")
  }

  /** Everyone on the instance, with this month's usage and limits. Owner and admins only. */
  @callable()
  async listPeople(): Promise<Person[]> {
    await this.requireAdmin()

    return listPeople(this.env.DB, Date.now())
  }

  /** Sets a person's monthly turn cap or turns them off. Owner and admins only; never yourself. */
  @callable()
  async setPersonLimit(input: SetPersonLimitInput): Promise<void> {
    const patch = SetPersonLimitInput.parse(input)

    await this.requireAdmin()

    if (patch.userId === this.name && patch.disabled)
      throw new Error("You cannot turn yourself off")

    const limit: Parameters<typeof setLimit>[2] = {}

    if (!isUndefined(patch.turnsPerMonth)) limit.turnsPerMonth = patch.turnsPerMonth

    if (!isUndefined(patch.disabled)) limit.disabled = patch.disabled

    await setLimit(this.env.DB, patch.userId, limit)

    if (patch.disabled) {
      const hub = await getAgentByName(this.env.USER_HUB, patch.userId)

      await hub.disconnectAccount()
    }
  }

  // ── Vector ─────────────────────────────────────────────────────────────

  /**
   * Every user has one Vector, the built-in setup bot. It starts on the engine most of their bots
   * use, else free Workers AI; its role is code (`VECTOR_ROLE`), so the stored one stays empty.
   *
   * `kind` is `'karta'` for every user who existed before the rename and `'vector'` for anyone
   * created after it. Both are the same bot: matching only the new value would insert a second
   * setup bot beside the one a user already has, so the lookup takes either.
   */
  private ensureVector(): void {
    const [existing] = this.sql<{
      id: number
    }>`SELECT id FROM bots WHERE kind IN ('karta', 'vector')`

    if (existing) {
      this.renameVector(existing.id)

      return
    }

    const usual = usualEngine(this.listBots())
    const engineId = usual?.engineId ?? DEFAULT_ENGINE.id
    const model = usual?.model ?? VECTOR_FREE_MODEL

    this.sql`INSERT INTO bots (name, role, avatar, engine_id, model, created_at, starter_prompts, kind)
      VALUES (${VECTOR_NAME}, '', ${VECTOR_AVATAR}, ${engineId}, ${model}, ${Date.now()},
        ${JSON.stringify(VECTOR_STARTERS)}, 'vector')`
  }

  /**
   * Moves a setup bot created before the rename to its new name, once. Only a bot still called
   * `Karta` is touched: a user who renamed it themselves keeps what they chose.
   */
  private renameVector(botId: number): void {
    this.sql`UPDATE bots SET name = ${VECTOR_NAME}
      WHERE id = ${botId} AND name = 'Karta' AND kind = 'karta'`
  }

  // ── Uploads ───────────────────────────────────────────────────────────

  /** Once a day, at a quiet hour: delete uploads nothing refers to (see `sweepUploads`). */
  private async scheduleUploadSweep(): Promise<void> {
    const planned = this.getSchedules().some((task) => task.callback === "sweepUploads")

    if (!planned) await this.schedule(UPLOAD_SWEEP_CRON, "sweepUploads")
  }

  /**
   * Deletes this user's uploads older than a day that no chat, queue or room names: files never
   * sent, and files of deleted bots and rooms. Every bot and room is asked first; if any of them
   * does not answer, the sweep throws and deletes nothing.
   */
  async sweepUploads(): Promise<void> {
    // The daily tick also retires old notification identities (60-day retention) and commitment
    // command results (30 days).
    pruneNotices(this.ctx.storage, Date.now())
    pruneCommitmentCommands(this.ctx.storage, Date.now())

    const ids = await Promise.all([
      ...this.listBots().map(async (bot) =>
        (await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, bot.id))).attachmentIds(),
      ),
      ...this.listRooms().map(async (room) =>
        (
          await getAgentByName(this.env.ROOM_AGENT, roomAgentName(this.name, room.id))
        ).attachmentIds(),
      ),
    ])

    const removed = await deleteOrphanUploads(
      this.env.BLOBS,
      this.name,
      new Set(ids.flat()),
      Date.now(),
    )

    if (removed > 0) console.log("deleted unreferenced uploads", { count: removed })
  }

  // ── Sandbox ───────────────────────────────────────────────────────────

  /** Starts this user's container if needed and reports which engine CLIs it has. */
  @callable()
  async checkSandbox(): Promise<{ running: boolean; codex: string; claude: string }> {
    const sandbox = this.env.SANDBOX.getByName(this.name)

    return sandbox.check()
  }

  /** Starts the engine CLI's own sign-in in the sandbox; the user finishes it at the link shown. */
  @callable()
  async startEngineLogin(input: EngineLoginInput): Promise<LoginPrompt> {
    const { engineId } = EngineLoginInput.parse(input)

    return this.env.SANDBOX.getByName(this.name).startLogin(engineId)
  }

  /** A paste-back sign-in (Claude): types the user's code into the waiting CLI and seals the result. */
  @callable()
  async submitEngineLogin(input: SubmitEngineLoginInput): Promise<EngineLoginStatus> {
    const { engineId, code } = SubmitEngineLoginInput.parse(input)
    const { status, loginFile } = await this.env.SANDBOX.getByName(this.name).submitLoginCode(code)
    const provider = engineById(engineId)?.keyProvider

    if (status.state === "done" && loginFile && provider) {
      await this.setApiKey({ provider, key: loginFile })
    }

    return status
  }

  /** Polled while signing in. When the CLI has written its login, seals it like a pasted key. */
  @callable()
  async engineLoginStatus(input: EngineLoginInput): Promise<EngineLoginStatus> {
    const { engineId } = EngineLoginInput.parse(input)
    const { status, loginFile } = await this.env.SANDBOX.getByName(this.name).collectLogin()
    const provider = engineById(engineId)?.keyProvider

    if (status.state === "done" && loginFile && provider) {
      await this.setApiKey({ provider, key: loginFile })
    }

    return status
  }

  // ── Local runners ─────────────────────────────────────────────────────

  /**
   * A pairing token for `bun run runner pair <token>`: the user id (so the Worker can route it)
   * and a one-time code that works for 10 minutes.
   */
  @callable()
  async createRunnerPairing(): Promise<{ pairToken: string; expiresAt: number }> {
    const { code, expiresAt } = await this.env.RUNNER_HUB.getByName(this.name).createPairCode()

    return { pairToken: `${this.name}.${code}`, expiresAt }
  }

  @callable()
  listRunners(): Promise<RunnerSummary[]> {
    return this.env.RUNNER_HUB.getByName(this.name).listRunners()
  }

  /** Forgets a runner; its bots move back to the cloud sandbox. */
  @callable()
  async deleteRunner(input: RunnerIdInput): Promise<void> {
    const { runnerId } = RunnerIdInput.parse(input)

    await this.env.RUNNER_HUB.getByName(this.name).deleteRunner(runnerId)
    this.sql`UPDATE bots SET runner_id = NULL WHERE runner_id = ${runnerId}`
  }

  // ── Projects ──────────────────────────────────────────────────────────

  /** The user's projects, pinned first; archived ones too (the page hides them). */
  @callable()
  listProjects(): Project[] {
    return listProjects(this.ctx.storage)
  }

  /**
   * Adds a folder on a runner as a project. The runner checks it first (an existing folder under
   * the user's home, symlinks resolved) and says whether it is a git repository and on which
   * branch; the project keeps the folder's real path.
   */
  @callable()
  async createProject(input: CreateProjectInput): Promise<Project> {
    const { runnerId, path, name } = CreateProjectInput.parse(input)
    const listing = await this.env.RUNNER_HUB.getByName(this.name).listDirs({ runnerId, path })

    // The listing of the home folder itself has no parent; a project is always inside it.
    if (listing.parent === null) {
      throw new Error("Pick a folder inside your home folder, not the home folder itself.")
    }

    // Worktree branches start with the user's name (`ada/…`), as people name their own branches.
    const userName = await nameOf(this.env.DB, this.name)

    return insertProject(this.ctx.storage, {
      name: name ?? folderName(listing.path),
      runnerId,
      path: listing.path,
      defaultBranch: listing.branch,
      branchPrefix: branchPrefixFor(userName),
      now: Date.now(),
    })
  }

  /** Renames, pins or archives a project. */
  @callable()
  updateProject(input: UpdateProjectInput): Project {
    const parsed = UpdateProjectInput.parse(input)
    const project = updateProject(this.ctx.storage, parsed)

    if (!project) throw new Error("No such project")

    return project
  }

  /** A project's settings: the setup command its new worktrees run, and their branch prefix. */
  @callable()
  setProjectSettings(input: ProjectSettingsInput): Project {
    const { projectId, setupCommand, branchPrefix } = ProjectSettingsInput.parse(input)

    const problem = branchPrefixProblem(branchPrefix)

    if (problem) throw new Error(problem)

    const project = saveProjectSettings(this.ctx.storage, projectId, {
      setupCommand: setupCommand || null,
      branchPrefix,
    })

    if (!project) throw new Error("No such project")

    return project
  }

  /**
   * Adds a Codex or Claude Code bot to a project's team, or takes one off; a bot marked "Only run
   * here" joins only projects on its own computer. A bot taken off stops at its chats' next message
   * there; its chats stay on the project's page.
   */
  @callable()
  async setProjectTeam(input: ProjectTeamInput): Promise<Project> {
    const { projectId, botId, member } = ProjectTeamInput.parse(input)
    const project = projectById(this.ctx.storage, projectId)

    if (!project) throw new Error("No such project")

    if (!member) {
      return this.savedTeam(projectId, withoutTeamMember(project.botIds, botId))
    }

    const bot = this.getBot(botId)

    if (!bot || bot.kind !== "bot") throw new Error("No such bot")

    if (engineById(bot.engineId)?.kind !== "cli") {
      throw new Error("Only Codex and Claude Code bots work in projects")
    }

    // A bot marked "Only run here" works only in projects on its own computer.
    if (!botRunsAt(bot, project.runnerId)) {
      const runners = bot.runnerId ? await this.listRunners() : []
      const name = runners.find((runner) => runner.id === bot.runnerId)?.name ?? null

      throw new Error(placeRefusal(bot, project.runnerId, name) ?? "This bot cannot join here")
    }

    return this.savedTeam(projectId, withTeamMember(project.botIds, botId))
  }

  /** A bot's chat was bound to a project (DO RPC from its BotAgent): the bot joins the team. */
  joinProjectTeam(input: { projectId: number; botId: number }): void {
    const { projectId, botId } = ProjectTeamInput.omit({ member: true }).parse(input)
    const project = projectById(this.ctx.storage, projectId)

    if (!project || onTeam(project, botId)) return

    this.savedTeam(projectId, withTeamMember(project.botIds, botId))
  }

  /** A chat's link routing keys changed (DO RPC from its BotAgent); none: it follows nothing. */
  setChatLinkKeys(input: ChatLinkKeysInput): void {
    const { botId, threadId, keys } = ChatLinkKeysInput.parse(input)

    setChatLinkKeys(this.ctx.storage, { botId, threadId }, keys)
  }

  /** The chats, of any bot, that follow an item an event names (DO RPC from a webhook's BotAgent). */
  linkedChats(input: LinkedChatsInput): LinkedChat[] {
    const { keys } = LinkedChatsInput.parse(input)

    return linkedChats(this.ctx.storage, keys)
  }

  /** Saves a project's team and returns the project. */
  private savedTeam(projectId: number, botIds: readonly number[]): Project {
    const project = saveProjectTeam(this.ctx.storage, projectId, botIds)

    if (!project) throw new Error("No such project")

    return project
  }

  /** Forgets a project; its folder stays as it is, and its chats can no longer send. */
  @callable()
  deleteProject(input: ProjectIdInput): void {
    const { projectId } = ProjectIdInput.parse(input)

    deleteProject(this.ctx.storage, projectId)
  }

  /** A runner's folders, for the add-project dialog (`GET /api/v1/runners/:id/dirs`). */
  listRunnerDirs(input: ListDirsInput): Promise<DirListing> {
    const parsed = ListDirsInput.parse(input)

    return this.env.RUNNER_HUB.getByName(this.name).listDirs(parsed)
  }

  /**
   * A project's chats across the user's bots, newest first (`GET /api/v1/projects/:id/chats`):
   * the team and every CLI bot on the project's runner are asked for their own, so a bot taken
   * off the team still lists its chats there.
   */
  async projectChats(input: ProjectIdInput): Promise<ProjectChat[]> {
    const { projectId } = ProjectIdInput.parse(input)
    const project = projectById(this.ctx.storage, projectId)

    if (!project) throw new Error("No such project")

    const bots = this.listBots().filter(
      (bot) =>
        engineById(bot.engineId)?.kind === "cli" &&
        (bot.runnerId === project.runnerId || onTeam(project, bot.id)),
    )

    const lists = await Promise.all(
      bots.map(async (bot) => {
        const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, bot.id))

        return agent.projectChats(projectId).catch(() => [])
      }),
    )

    return lists.flat().sort((a, b) => b.lastAt - a.lastAt)
  }

  /**
   * "New chat in project": a new chat of one of the user's CLI bots on the project's runner, bound
   * to it. Returns the chat, for the app to open.
   */
  @callable()
  async startProjectChat(
    input: StartProjectChatInput,
  ): Promise<{ botId: number; threadId: number }> {
    const { projectId, botId, environment } = StartProjectChatInput.parse(input)

    if (!this.hasBot(botId)) throw new Error("No such bot")

    const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))
    const threadId = await agent.startProjectChat({ projectId, environment })

    return { botId, threadId }
  }

  /** One project for a BotAgent's turn or chat, over DO RPC; null once deleted. */
  projectFor(input: number): Project | null {
    const projectId = ProjectId.parse(input)

    return projectById(this.ctx.storage, projectId)
  }

  // ── Shared memory ─────────────────────────────────────────────────────

  /** USER.md: what every bot of this user knows about them. Empty until written. */
  @callable()
  getUserMemory() {
    const [row] = this.sql<{ body: string; updated_at: number }>`
      SELECT body, updated_at FROM user_memory WHERE path = ${USER_MEMORY_FILE}`

    return { body: row?.body ?? "", updatedAt: row?.updated_at ?? null }
  }

  /** Replaces USER.md as the user (Settings). */
  @callable()
  setUserMemory(input: SetUserMemoryInput): void {
    const { body } = SetUserMemoryInput.parse(input)

    this.saveUserMemory(body, USER_AUTHOR)
  }

  /**
   * DO RPC from a BotAgent's `user_memory_write` (after the user allowed it): replaces USER.md, with
   * the bot and its turn in the history, so a bot's change never reads as the user's.
   */
  botWriteUserMemory(input: BotUserMemoryInput): void {
    const { body, ...source } = BotUserMemoryInput.parse(input)

    if (!this.getBot(source.botId)) throw new Error("This bot no longer exists.")

    this.saveUserMemory(body, botAuthor(source))
  }

  /** USER.md's history: every version, who wrote it and from which chat; newest first. */
  @callable()
  userMemoryHistory(): MemoryRevision[] {
    return memoryRevisions(this.ctx.storage, USER_MEMORY_FILE)
  }

  /** Restores a version of USER.md as a new one, unless it changed since the history was read. */
  @callable()
  restoreUserMemory(input: RestoreMemoryInput): void {
    const { id, expectedRevision } = RestoreMemoryInput.parse(input)

    this.ctx.storage.transactionSync(() => {
      const target = restoreTarget(this.ctx.storage, id, expectedRevision)

      if (target.path !== USER_MEMORY_FILE) throw new Error("That version is not of USER.md.")

      this.saveUserMemory(target.body ?? "", { ...USER_AUTHOR, restoredFrom: id })
    })
  }

  /** Writes USER.md and records the change in its history, in one transaction. */
  private saveUserMemory(body: string, author: MemoryAuthor): void {
    this.ctx.storage.transactionSync(() => {
      const now = Date.now()
      const before = this.getUserMemory()

      recordMemoryRevision(
        this.ctx.storage,
        USER_MEMORY_FILE,
        before.updatedAt === null ? null : before.body,
        body,
        now,
        author,
      )
      this.sql`INSERT INTO user_memory (path, body, updated_at)
        VALUES (${USER_MEMORY_FILE}, ${body}, ${now})
        ON CONFLICT (path) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`
    })
  }

  /**
   * Compare-and-set save of USER.md: writes only if it is still the version the editor loaded,
   * otherwise returns the newer copy. Read and write run in one synchronous DO turn, so no bot
   * write can land between them.
   */
  writeUserMemory(input: WriteUserMemoryInput) {
    const { body, expectedUpdatedAt } = WriteUserMemoryInput.parse(input)
    const current = this.getUserMemory()

    if (current.updatedAt !== expectedUpdatedAt) return { saved: false, memory: current }

    this.setUserMemory({ body })

    return { saved: true, memory: this.getUserMemory() }
  }

  // ── Skills ────────────────────────────────────────────────────────────

  /** Adds each bundled skill once, as a global skill, unless the user has one with that name. */
  private seedSkills(): void {
    const now = Date.now()

    for (const skill of BUNDLED_SKILLS) {
      const [seen] = this.sql`SELECT 1 AS seen FROM seeded_skills WHERE name = ${skill.name}`

      if (seen) continue

      this.sql`INSERT OR IGNORE INTO skills (name, description, body, source, global, created_at, updated_at)
        VALUES (${skill.name}, ${skill.description}, ${skill.body}, ${"Vex"}, 1, ${now}, ${now})`
      this.sql`INSERT INTO seeded_skills (name) VALUES (${skill.name})`
    }
  }

  @callable()
  listSkills(): Skill[] {
    const paths = new Map<number, string[]>()

    for (const row of this.sql<{ skill_id: number; path: string }>`
      SELECT skill_id, path FROM skill_files ORDER BY path`) {
      paths.set(row.skill_id, [...(paths.get(row.skill_id) ?? []), row.path])
    }

    return SkillRow.array()
      .parse(this.sql`SELECT * FROM skills ORDER BY name`)
      .map((row) => toSkill(row, paths.get(row.id)))
  }

  /** Adds a skill from a whole `SKILL.md`, or replaces the one with that name (or `id`). */
  @callable()
  saveSkill(input: SaveSkillInput, source: string | null = null): Skill {
    const { markdown, id } = SaveSkillInput.parse(input)
    const parsed = parseSkillMd(markdown)

    if (!parsed.ok) throw new Error(parsed.error)

    const { name, description, body } = parsed.skill
    const now = Date.now()

    const [clash] = this.sql<{ id: number }>`SELECT id FROM skills WHERE name = ${name}`

    if (!isUndefined(id) && clash && clash.id !== id) {
      throw new Error(`Another skill is already called ${name}`)
    }

    const targetId = id ?? clash?.id

    // Saved here, a skill no longer matches what was installed: it keeps its files, not its digest.
    if (isUndefined(targetId)) {
      this.sql`INSERT INTO skills (name, description, body, source, created_at, updated_at)
        VALUES (${name}, ${description}, ${body}, ${source}, ${now}, ${now})`
    } else {
      this.sql`UPDATE skills SET name = ${name}, description = ${description}, body = ${body},
        source = COALESCE(${source}, source), version = NULL, digest = NULL, updated_at = ${now}
        WHERE id = ${targetId}`
    }

    const saved = this.listSkills().find((skill) => skill.name === name)

    if (!saved) throw new Error("The skill was not saved")

    return saved
  }

  /**
   * What a pasted source holds (an npx skills add command, a GitHub repo or link, a site), for the
   * user to read before installing: each skill's SKILL.md, files, what was left out, and whether the
   * library already has it. Nothing is installed or run.
   */
  @callable()
  async previewSkills(input: PreviewSkillsInput): Promise<SkillPreview> {
    const { input: pasted } = PreviewSkillsInput.parse(input)
    const bundle = await fetchSkillBundle(parseSkillRef(pasted))
    const library = new Map(this.listSkills().map((skill) => [skill.name, skill]))

    return {
      source: bundle.source,
      version: bundle.version,
      skills: bundle.skills.map((skill) => ({
        name: skill.name,
        description: skill.description,
        body: skillBody(skill.files[0]?.content ?? ""),
        digest: skill.digest,
        files: skill.files.slice(1).map((file) => file.path),
        skipped: skill.skipped,
        status: libraryStatus(library.get(skill.name), skill.digest),
      })),
    }
  }

  /**
   * Installs the skills the user ticked, exactly as reviewed: the source is fetched again at the
   * reviewed `version`, and nothing is installed if a skill's digest changed since. `global` gives
   * them to every bot (it never takes a skill away from bots that have it).
   */
  @callable()
  async installSkills(input: InstallSkillsInput): Promise<Skill[]> {
    const { source, version, picks, global } = InstallSkillsInput.parse(input)
    const bundle = await fetchSkillBundle(parseSkillRef(source), version || null)

    const found = picks.map((pick) => {
      const skill = bundle.skills.find((candidate) => candidate.name === pick.name)

      if (!skill) throw new Error(`${pick.name} is no longer at ${source}. Preview it again.`)

      if (skill.digest !== pick.digest) {
        throw new Error(
          `${pick.name} changed since you reviewed it. Preview it again before installing.`,
        )
      }

      return skill
    })

    const names = this.ctx.storage.transactionSync(() =>
      found.map((skill) => this.storeInstalledSkill(skill, bundle.source, bundle.version, global)),
    )

    const installed = new Set(names)

    return this.listSkills().filter((skill) => installed.has(skill.name))
  }

  /** Writes one installed skill (row and files), replacing a skill of the same name. */
  private storeInstalledSkill(
    skill: FoundSkill,
    source: string,
    version: string,
    global: boolean,
  ): string {
    const parsed = parseSkillMd(skill.files[0]?.content ?? "")

    if (!parsed.ok) throw new Error(`${skill.name}: ${parsed.error}`)

    const { name, description, body } = parsed.skill
    const now = Date.now()
    const pinned = version || null

    this.sql`INSERT INTO skills (name, description, body, source, global, created_at, updated_at, version, digest)
      VALUES (${name}, ${description}, ${body}, ${source}, ${global ? 1 : 0}, ${now}, ${now}, ${pinned}, ${skill.digest})
      ON CONFLICT (name) DO UPDATE SET description = excluded.description, body = excluded.body,
        source = excluded.source, global = MAX(skills.global, excluded.global),
        updated_at = excluded.updated_at, version = excluded.version, digest = excluded.digest`

    const [row] = this.sql<{ id: number }>`SELECT id FROM skills WHERE name = ${name}`

    if (!row) throw new Error(`${name} was not saved`)

    this.sql`DELETE FROM skill_files WHERE skill_id = ${row.id}`

    for (const file of skill.files.slice(1)) {
      this.sql`INSERT INTO skill_files (skill_id, path, content) VALUES (${row.id}, ${file.path}, ${file.content})`
    }

    return name
  }

  @callable()
  deleteSkill(input: SkillIdInput): void {
    const { id } = SkillIdInput.parse(input)

    this.sql`DELETE FROM bot_skills WHERE skill_id = ${id}`
    this.sql`DELETE FROM skill_files WHERE skill_id = ${id}`
    this.sql`DELETE FROM skills WHERE id = ${id}`
  }

  @callable()
  setSkillGlobal(input: SetSkillGlobalInput): void {
    const { id, global } = SetSkillGlobalInput.parse(input)

    this.sql`UPDATE skills SET global = ${global ? 1 : 0} WHERE id = ${id}`
  }

  @callable()
  setBotSkills(input: SetBotSkillsInput): void {
    const { botId, skillIds } = SetBotSkillsInput.parse(input)
    const known = new Set(this.listSkills().map((skill) => skill.id))

    this.ctx.storage.transactionSync(() => {
      this.sql`DELETE FROM bot_skills WHERE bot_id = ${botId}`

      for (const skillId of skillIds) {
        if (known.has(skillId))
          this.sql`INSERT INTO bot_skills (bot_id, skill_id) VALUES (${botId}, ${skillId})`
      }
    })
  }

  /** Gives one skill to one bot (a bot saved it). Global skills need no row. DO RPC. */
  giveSkillToBot(botId: number, skillId: number): void {
    this.sql`INSERT OR IGNORE INTO bot_skills (bot_id, skill_id) VALUES (${botId}, ${skillId})`
  }

  private skillIdsOf(botId: number): number[] {
    return this.sql<{ skill_id: number }>`
      SELECT skill_id FROM bot_skills WHERE bot_id = ${botId}`.map((row) => row.skill_id)
  }

  /** The skills a bot has this turn: every global one plus its own. DO RPC for the bot's BotAgent. */
  skillsForBot(botId: number): SkillDoc[] {
    const rows = SkillRow.array().parse(
      this.sql`SELECT * FROM skills
        WHERE global = 1 OR id IN (SELECT skill_id FROM bot_skills WHERE bot_id = ${botId})
        ORDER BY name`,
    )

    return rows.map((row) => {
      const files = this.sql<{ path: string; content: string }>`
        SELECT path, content FROM skill_files WHERE skill_id = ${row.id} ORDER BY path`

      const skill: SkillDoc = { name: row.name, description: row.description, body: row.body }

      if (files.length > 0) skill.files = files.map(({ path, content }) => ({ path, content }))

      return skill
    })
  }

  // ── Notifications ─────────────────────────────────────────────────────

  /** Sends the test notice to this user's open apps and waits; reports whether it went out. */
  @callable()
  async testPush(): Promise<{ sent: number; total: number }> {
    const notice = testNotice()

    this.queueNotice(notice)
    await this.drainNotifications()

    return noticeSummary(this.ctx.storage, notice.eventId)
  }

  /**
   * Records one notice and returns; delivery to the user's apps runs in the background (the app
   * decides whether to show it: not while its window is in front, or for a turn's notice, not
   * while that chat is). DO RPC for this user's BotAgents and RoomAgents.
   */
  async notify(input: PushNotice): Promise<void> {
    const notice = PushNotice.parse(input)
    const botId = noticeBotId(notice)

    // A muted bot sends no updates; its cards and replies still show in Inbox. What needs the user
    // (an approval) still notifies, or the bot would wait silently until the card expires.
    if (notice.kind !== "needs-you" && botId !== null && this.getBot(botId)?.muted === true) return

    this.queueNotice(notice)
    this.kickNotifications()
  }

  /** Persist before network I/O; safe to call inside a commitment's transaction. */
  private queueNotice(notice: PushNotice): void {
    const now = Date.now()

    // One delivery, to the user's apps; an open app is where it shows, so it never counts as away.
    enqueueNotice(
      this.ctx.storage,
      notice,
      [APPS_ENDPOINT],
      false,
      now,
      this.noticeTiming(notice, now),
    )
  }

  /**
   * When a notice may go: quiet hours, and a commitment's alerts held while it is snoozed and
   * during its own quiet hours.
   */
  private noticeTiming(notice: PushNotice, now: number) {
    const subject = notice.subject

    const item =
      subject?.kind === "commitment" ? findCommitment(this.ctx.storage, subject.id) : null

    return deliveryTiming(notice.kind, now, this.notificationSettings(), {
      notBefore: item?.snoozedUntil ?? null,
      quiet: item ? { quietHours: item.quietHours, timezone: item.timezone } : null,
    })
  }

  /** The user's alert policy: timezone and quiet hours (none until set). */
  @callable()
  notificationSettings(): NotificationSettings {
    const [row] = this.sql<{ timezone: string; quiet_hours: string | null }>`
      SELECT timezone, quiet_hours FROM notification_settings WHERE id = 1`

    if (!row) return { timezone: "UTC", quietHours: null }

    return { timezone: row.timezone, quietHours: parseQuietHours(row.quiet_hours) }
  }

  /**
   * Saves the alert policy. Waiting deliveries are looked at again at once, so ending quiet hours
   * early sends what was held.
   */
  @callable()
  setNotificationSettings(input: NotificationSettings): void {
    const { timezone, quietHours } = NotificationSettings.parse(input)

    if (!isTimezone(timezone)) throw new Error(`${timezone} is not a timezone. Try Asia/Kolkata.`)

    const quiet = quietHours ? JSON.stringify(quietHours) : null

    this.sql`INSERT INTO notification_settings (id, timezone, quiet_hours) VALUES (1, ${timezone}, ${quiet})
      ON CONFLICT (id) DO UPDATE SET timezone = excluded.timezone, quiet_hours = excluded.quiet_hours`
    this.sql`UPDATE notification_deliveries SET next_at = ${Date.now()} WHERE status = 'pending'`
    this.kickNotifications()
  }

  /** The newest notifications and what happened to each, for Settings → Notifications. */
  @callable()
  notificationHistory(): NotificationRecord[] {
    return notificationRecords(this.ctx.storage)
  }

  /** Drain now in the background, with an alarm one lease later in case that drain dies. */
  private kickNotifications(): void {
    this.ctx.waitUntil(this.planNotificationDrain(true).then(async () => this.drainNotifications()))
  }

  /**
   * Keeps exactly one one-shot `drainNotifications` alarm at the earliest due delivery (or none),
   * and cancels any recurring one (the retired minute cron).
   */
  private async planNotificationDrain(backstop: boolean): Promise<void> {
    const now = Date.now()
    const wanted = nextDrainAt(nextNoticeDue(this.ctx.storage, now), now, backstop)

    const planned = (await this.listSchedules()).flatMap((task) =>
      task.callback === "drainNotifications"
        ? [
            {
              id: task.id,
              at: task.time * 1000,
              recurring: task.type === "cron" || task.type === "interval",
            },
          ]
        : [],
    )

    const plan = drainPlan(planned, wanted, now)

    await Promise.all(plan.cancel.map(async (id) => this.cancelSchedule(id)))

    if (plan.at !== null) await this.schedule(new Date(plan.at), "drainNotifications")
  }

  /** Sends claimed endpoints independently, then plans the next drain. Expired updates never retry. */
  async drainNotifications(): Promise<void> {
    const deliveries = claimNotices(this.ctx.storage, Date.now())

    try {
      await Promise.all(deliveries.map(async (delivery) => this.deliver(delivery)))
    } finally {
      await this.planNotificationDrain(false)
    }
  }

  /** One claimed delivery: the policy, quiet hours, the state recheck, then the apps. */
  private async deliver(delivery: NoticeDelivery): Promise<void> {
    const action = deliveryAction({ watching: false, kind: delivery.notice.kind, subscribed: true })

    if (action !== "send") {
      finishNotice(this.ctx.storage, delivery, action, Date.now())

      return
    }

    // Quiet hours may have begun (or been set) since this notice was queued.
    const now = Date.now()
    const timing = this.noticeTiming(delivery.notice, now)

    if (timing.drop) {
      finishNotice(this.ctx.storage, delivery, "suppressed", now)

      return
    }

    if (timing.at > now) {
      deferNotice(this.ctx.storage, delivery, timing.at)

      return
    }

    const outcome = await this.deliverCurrentNotice(delivery.notice).catch(() => "failed" as const)

    finishNotice(this.ctx.storage, delivery, outcome, Date.now())
  }

  /** Recheck actionable state immediately before delivery, including retries. */
  private async deliverCurrentNotice(notice: PushNotice): Promise<DeliveryOutcome> {
    const subject = notice.subject

    if (subject?.kind === "commitment") {
      const current = findCommitment(this.ctx.storage, subject.id)

      if (!commitmentNoticeCurrent(current, commitmentNoticeReason(notice))) return "suppressed"
    }

    if (subject?.kind === "card") {
      if (!this.listBots().some((bot) => bot.id === subject.botId)) return "suppressed"

      const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, subject.botId))

      const open = await withTimeout(
        bot.hasOpenCard({ cardId: subject.cardId }),
        CARD_RECHECK_TIMEOUT_MS,
      )

      if (!open) return "suppressed"
    }

    return this.showOnApps(notice)
  }

  /**
   * Sends a notice to every app this user has open (the desktop app keeps its socket while its
   * window is hidden). None open: `failed`, so the outbox retries a few times before giving up.
   */
  private showOnApps(notice: PushNotice): DeliveryOutcome {
    if ([...this.getConnections()].length === 0) return "failed"

    const message: NotificationMessage = {
      type: "notification",
      eventId: notice.eventId,
      kind: notice.kind,
      title: notice.title,
      body: notice.body,
      url: notice.url,
      tag: notice.tag,
    }

    // A turn's notice names its chat, so the app can skip it while that chat is in front.
    if (notice.subject?.kind === "chat") {
      message.chat = { botId: notice.subject.botId, threadId: notice.subject.threadId }
    }

    this.broadcast(JSON.stringify(message))

    return "sent"
  }

  // ── Plan usage ────────────────────────────────────────────────────────

  /**
   * How much of each subscription CLI's plan is used (Claude Code, Codex), read with the user's
   * sealed sign-in in Vex. Kept for {@link PLAN_USAGE_TTL_MS}; engines without a sign-in are
   * `signed-out`. Vendor errors never throw: they come back as `error`.
   */
  async planUsage(): Promise<PlanUsage[]> {
    return this.readPlanUsage(PLAN_USAGE_TTL_MS)
  }

  /** Plan usage, reusing a reading younger than `maxAgeMs`. */
  private async readPlanUsage(maxAgeMs: number): Promise<PlanUsage[]> {
    const now = Date.now()
    const cached = this.planUsageCache

    if (cached && now - cached.at < maxAgeMs) return cached.usage

    const engines = [
      { engineId: "claude-code" as const, provider: "claude-auth" as const, read: readClaudeUsage },
      { engineId: "codex" as const, provider: "codex-auth" as const, read: readCodexUsage },
    ]

    const usage = await Promise.all(
      engines.map(async ({ engineId, provider, read }): Promise<PlanUsage> => {
        const login = await this.getApiKey(provider).catch(() => null)

        if (!login)
          return {
            engineId,
            status: "signed-out",
            plan: null,
            windows: [],
            lines: [],
            checkedAt: now,
          }

        return { engineId, ...(await read(login, now)), checkedAt: now }
      }),
    )

    this.planUsageCache = { at: now, usage }

    return usage
  }

  // ── Engine status and fallback ────────────────────────────────────────

  /**
   * Every engine as bots see it, over DO RPC: signed in or keyed, the subscription CLIs' plan
   * windows (a reading up to {@link BOT_PLAN_USAGE_TTL_MS} old), and the failures each is cooling
   * down from. Read by `engine_status` and each turn of a bot with fallbacks.
   */
  async engineStatus(): Promise<EngineStatus[]> {
    const now = Date.now()
    const usage = await this.readPlanUsage(BOT_PLAN_USAGE_TTL_MS)
    const failures = engineFailures(this.ctx.storage, now)

    const keys = new Set(
      this.sql<{ provider: ApiKeyProvider }>`SELECT provider FROM api_keys`.map(
        (row) => row.provider,
      ),
    )

    return ENGINES.map((engine) => ({
      engineId: engine.id,
      label: engine.label.split(" (")[0] ?? engine.label,
      kind: engine.kind,
      signedIn: engine.keyProvider === null || keys.has(engine.keyProvider),
      plan: usage.find((reading) => reading.engineId === engine.id) ?? null,
      failures: failures.filter((failure) => failure.engineId === engine.id),
    }))
  }

  /** A BotAgent's turn failed on an engine: every bot skips it until the failure's `until`. */
  noteEngineFailure(input: NoteEngineFailureInput): void {
    const failure = NoteEngineFailureInput.parse(input)

    noteEngineFailure(this.ctx.storage, failure)
  }

  /** A BotAgent's turn got through on an engine: its failures no longer count. */
  clearEngineFailures(input: ClearEngineFailuresInput): void {
    const { engineId } = ClearEngineFailuresInput.parse(input)

    clearEngineFailures(this.ctx.storage, engineId)
  }

  // ── MCP servers ───────────────────────────────────────────────────────

  /** Connects a remote MCP server for this user. OAuth servers come back with an `authUrl` to visit. */
  @callable()
  async connectMcpServer(input: ConnectMcpServerInput): Promise<McpServerSummary> {
    const parsed = ConnectMcpServerInput.parse(input)
    const { name, url } = parsed

    if (Object.values(this.connectorState().servers).some((server) => server.name === name)) {
      throw new Error(`A server named ${name} is already connected`)
    }

    const native = nativeConnectorOf(url)
    const id = native ? await this.addNativeConnector(name, native) : await this.addRemote(parsed)

    const summary = this.listMcpServers().find((server) => server.id === id)

    if (!summary) throw new Error("The server did not register")

    return summary
  }

  /** Adds a remote MCP server through the agents SDK; returns its id. */
  private async addRemote(input: ConnectMcpServerInput): Promise<string> {
    const options: AddMcpServerOptions = { callbackHost: this.env.BETTER_AUTH_URL }

    if (input.bearerToken) {
      options.transport = { headers: { Authorization: `Bearer ${input.bearerToken}` } }
    }

    const { id } = await this.addMcpServer(input.name, input.url, options)

    return id
  }

  /**
   * Adds a native connector (Gmail, Google Calendar) and starts its sign-in, which returns to the
   * shared callback path where the Worker finds this hub again from the id in `state`.
   */
  private async addNativeConnector(name: string, connector: NativeConnectorId): Promise<string> {
    const { issuer } = NATIVE_CONNECTORS[connector]

    if (!this.oauthClients()[issuer]) throw new Error(ISSUER_SETUP[issuer])

    const id = `${connector}-${randomToken(12)
      .toLowerCase()
      .replaceAll(/[^a-z0-9]/g, "")}`

    this.sql`INSERT INTO native_connectors (id, name, connector, created_at)
      VALUES (${id}, ${name}, ${connector}, ${Date.now()})`
    await this.env.OAUTH_KV.put(callbackOwnerKey(id), this.name)
    await this.startGrant(id)

    return id
  }

  /** The native connectors the user added, by id. */
  private nativeConnectors(): Map<string, { name: string; connector: NativeConnectorId }> {
    return new Map(
      this.sql<{ id: string; name: string; connector: string }>`
        SELECT id, name, connector FROM native_connectors`.flatMap((row) => {
        const connector = NativeConnectorId.safeParse(row.connector)

        return connector.success ? [[row.id, { name: row.name, connector: connector.data }]] : []
      }),
    )
  }

  /**
   * Every connected server, remote (the agents SDK's) and native, in one shape, with their tool
   * listings. Native ones are `ready` once signed in, `authenticating` while a sign-in waits.
   */
  private connectorState(): {
    servers: Record<string, ConnectorServer>
    tools: McpToolListing[]
  } {
    const state = this.getMcpServers()
    const servers: Record<string, ConnectorServer> = {}

    for (const [id, server] of Object.entries(state.servers)) {
      servers[id] = {
        name: server.name,
        url: server.server_url,
        state: server.state,
        authUrl: server.auth_url,
        error: server.error,
      }
    }

    const grants = new Map(
      this.sql<{ server_id: string; auth_url: string | null; signed_in: number }>`
        SELECT server_id, auth_url, ciphertext IS NOT NULL AS signed_in FROM mcp_grants`.map(
        (row) => [row.server_id, row],
      ),
    )
    const tools: McpToolListing[] = [...state.tools]

    for (const [id, native] of this.nativeConnectors()) {
      const grant = grants.get(id)
      const signedIn = grant?.signed_in === 1

      servers[id] = {
        name: native.name,
        url: nativeUrl(native.connector),
        state: signedIn ? "ready" : grant?.auth_url ? "authenticating" : "failed",
        authUrl: signedIn ? null : (grant?.auth_url ?? null),
        error: signedIn || grant?.auth_url ? null : "Sign in again from Settings → Connectors",
      }

      for (const tool of NATIVE_CONNECTORS[native.connector].tools) {
        tools.push({
          serverId: id,
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: tool.annotations,
        })
      }
    }

    return { servers, tools }
  }

  /**
   * Adds the vendor skills of each directory server that is ready (connected and signed in) to
   * the library, once per directory entry. A failed install is logged and never touches the server.
   */
  private async installServerSkills(): Promise<void> {
    const { servers } = this.getMcpServers()

    for (const [id, server] of Object.entries(servers)) {
      if (server.state !== "ready" || this.skillsChecked.has(id)) continue

      this.skillsChecked.add(id)

      const entry = FEATURED_MCP_SERVERS.find((featured) => featured.url === server.server_url)

      if (!entry?.skills) continue

      await this.installDirectorySkills(entry.id, entry.skills).catch((cause) => {
        console.warn("vendor skills not installed", {
          server: entry.id,
          error: errorMessage(cause, "unknown error"),
        })
      })
    }
  }

  /**
   * Installs a directory entry's skills at their pinned commit, as non-global skills the user then
   * gives to bots. Skips names the library already has, and never runs twice for one entry, so a
   * skill the user deleted stays deleted.
   */
  private async installDirectorySkills(entryId: string, skills: McpDirectorySkills): Promise<void> {
    const doneKey = `directory-skills:${entryId}`

    if (await this.ctx.storage.get<string>(doneKey)) return

    const { owner, repo, commit, path, names } = skills
    const ref = { kind: "github", owner, repo, ref: commit, path, skills: names } as const
    const bundle = await fetchSkillBundle(ref, commit)
    const library = new Set(this.listSkills().map((skill) => skill.name))

    this.ctx.storage.transactionSync(() => {
      for (const skill of bundle.skills) {
        if (!library.has(skill.name))
          this.storeInstalledSkill(skill, bundle.source, bundle.version, false)
      }
    })

    await this.ctx.storage.put(doneKey, bundle.version)
  }

  /** Searches the public MCP Registry for remote servers (unvetted; the UI says so). */
  @callable()
  async searchMcpDirectory(input: SearchMcpDirectoryInput): Promise<McpDirectoryEntry[]> {
    const { query } = SearchMcpDirectoryInput.parse(input)

    const url = `${MCP_REGISTRY_URL}?${new URLSearchParams({ search: query, limit: "100" })}`
    const response = await fetch(url, { headers: { Accept: "application/json" } })

    if (!response.ok) throw new Error(`The MCP Registry answered ${response.status}`)

    return registryEntries(await response.json()).slice(0, 30)
  }

  @callable()
  async disconnectMcpServer(input: DisconnectMcpServerInput): Promise<void> {
    const { serverId } = DisconnectMcpServerInput.parse(input)

    if (this.nativeConnectors().has(serverId)) {
      this.sql`DELETE FROM native_connectors WHERE id = ${serverId}`
      this.sql`DELETE FROM mcp_grants WHERE server_id = ${serverId}`
      await this.env.OAUTH_KV.delete(callbackOwnerKey(serverId))
    } else {
      await this.removeMcpServer(serverId)
    }

    this.sql`DELETE FROM bot_mcp_servers WHERE server_id = ${serverId}`
    this.sql`DELETE FROM bot_mcp_tools_off WHERE server_id = ${serverId}`
  }

  @callable()
  listMcpServers(): McpServerSummary[] {
    const state = this.connectorState()

    return Object.entries(state.servers).map(([id, server]) => ({
      id,
      name: server.name,
      url: server.url,
      state: server.state,
      authUrl: server.authUrl,
      error: server.error,
      toolCount: state.tools.filter((tool) => tool.serverId === id).length,
      tools: state.tools.flatMap((tool) =>
        tool.serverId === id ? [{ name: tool.name, description: tool.description ?? "" }] : [],
      ),
    }))
  }

  /** Replaces the set of MCP servers a bot may use. */
  @callable()
  setBotServers(input: SetBotServersInput): void {
    const { botId, serverIds } = SetBotServersInput.parse(input)
    const known = new Set(Object.keys(this.connectorState().servers))

    this.ctx.storage.transactionSync(() => {
      this.sql`DELETE FROM bot_mcp_servers WHERE bot_id = ${botId}`

      for (const serverId of serverIds) {
        if (known.has(serverId))
          this.sql`INSERT INTO bot_mcp_servers (bot_id, server_id) VALUES (${botId}, ${serverId})`
      }
    })
  }

  /** Switches one tool of an allowed server on or off for a bot. */
  @callable()
  setBotTool(input: SetBotToolInput): void {
    const { botId, serverId, toolName, enabled } = SetBotToolInput.parse(input)

    if (enabled) {
      this.sql`DELETE FROM bot_mcp_tools_off
        WHERE bot_id = ${botId} AND server_id = ${serverId} AND tool_name = ${toolName}`
    } else {
      this.sql`INSERT OR IGNORE INTO bot_mcp_tools_off (bot_id, server_id, tool_name)
        VALUES (${botId}, ${serverId}, ${toolName})`
    }
  }

  private toolsOffOf(botId: number): string[] {
    return this.sql<{ server_id: string; tool_name: string }>`
      SELECT server_id, tool_name FROM bot_mcp_tools_off WHERE bot_id = ${botId}`.map((row) =>
      mcpToolKey(row.server_id, row.tool_name),
    )
  }

  private serverIdsOf(botId: number): string[] {
    return this.sql<{
      server_id: string
    }>`SELECT server_id FROM bot_mcp_servers WHERE bot_id = ${botId}`.map((row) => row.server_id)
  }

  /**
   * The MCP tool rows a bot may call this turn, as JSON (`ToolDef[]`): their schemas are free-form,
   * so the BotAgent parses them at its edge. DO RPC for the bot's own BotAgent.
   */
  async toolsForBot(botId: number): Promise<string> {
    await this.mcp.waitForConnections({ timeout: 10_000 })

    const state = this.connectorState()
    const names = new Map(Object.entries(state.servers).map(([id, server]) => [id, server.name]))

    const defs: ToolDef[] = mcpToolDefs(
      state.tools,
      names,
      new Set(this.serverIdsOf(botId)),
      new Set(this.toolsOffOf(botId)),
    )

    return JSON.stringify(defs)
  }

  /** Names of the MCP servers a bot may use, for `#name` tags in its messages. DO RPC only. */
  serverNamesForBot(botId: number): string[] {
    const servers = this.connectorState().servers

    return this.serverIdsOf(botId).flatMap((id) => servers[id]?.name ?? [])
  }

  /** Runs one MCP tool for a bot, after checking the bot may use that server. DO RPC only. */
  async callMcpTool(
    botId: number,
    call: { serverId: string; toolName: string; argsJson: string },
  ): Promise<ToolResultText> {
    if (!this.serverIdsOf(botId).includes(call.serverId)) {
      throw new Error("This bot is not allowed to use that server")
    }

    if (this.toolsOffOf(botId).includes(mcpToolKey(call.serverId, call.toolName))) {
      throw new Error("That tool is switched off for this bot")
    }

    await this.mcp.waitForConnections({ timeout: 10_000 })

    const native = this.nativeConnectors().get(call.serverId)

    if (native) {
      const token = await this.grantAccessToken(call.serverId)

      if (!token) throw new Error(`Sign in to ${native.name} again in Settings → Connectors`)

      return runNativeTool(native.connector, call.toolName, JSON.parse(call.argsJson), token)
    }

    const args: unknown = JSON.parse(call.argsJson)

    const result = await this.mcp.callTool({
      serverId: call.serverId,
      name: call.toolName,
      arguments: isObject(args) ? args : {},
    })

    return mcpResultText(result)
  }

  /**
   * MCP sign-in for this hub: tokens sealed with the user's key, and fixed clients for servers
   * without dynamic client registration.
   */
  override createMcpOAuthProvider(callbackUrl: string): AgentMcpOAuthProvider {
    const provider = new SealedMcpOAuthProvider(this.ctx.storage, this.name, callbackUrl, {
      keys: () => this.openingKeys(),
    })

    // SAFETY: it is the SDK's own provider class; the one mismatch is `clientMetadataUrl`, typed
    // `string | undefined` by the SDK and optional in its interface, which this repo's
    // exactOptionalPropertyTypes reads strictly. It is never set here, and the SDK checks for it.
    return provider as AgentMcpOAuthProvider
  }

  // ── Fixed-client sign-ins (Google's Workspace servers) ─────────────────

  /** Where the issuer sends the user back: one exact URI, registered with the client. */
  private grantRedirectUri(): string {
    return new URL(`/${FIXED_CLIENT_CALLBACK_PATH}`, this.env.BETTER_AUTH_URL).toString()
  }

  /** Starts (or restarts) a fixed-client server's sign-in; the server card shows its URL. */
  private async startGrant(serverId: string, expectedNonce?: string | null): Promise<string> {
    const native = this.nativeConnectors().get(serverId)
    const fixed = native ? NATIVE_CONNECTORS[native.connector] : null
    const credentials = fixed ? this.oauthClients()[fixed.issuer] : undefined

    if (!fixed || !credentials) throw new Error("This server doesn't use a Vex sign-in")

    const nonce = randomToken(16)
    const verifier = randomToken(48)
    const authUrl = authorizationUrl({
      issuer: fixed.issuer,
      clientId: credentials.clientId,
      redirectUri: this.grantRedirectUri(),
      scopes: fixed.scopes,
      state: `${nonce}.${serverId}`,
      codeChallenge: await pkceChallenge(verifier),
    })

    if (!isUndefined(expectedNonce)) {
      if (expectedNonce === null) {
        this.sql`UPDATE mcp_grants SET nonce = ${nonce}, code_verifier = ${verifier},
          started_at = ${Date.now()}, auth_url = ${authUrl}
          WHERE server_id = ${serverId} AND nonce IS NULL AND ciphertext IS NULL`
      } else {
        this.sql`UPDATE mcp_grants SET nonce = ${nonce}, code_verifier = ${verifier},
          started_at = ${Date.now()}, auth_url = ${authUrl}
          WHERE server_id = ${serverId} AND nonce = ${expectedNonce}`
      }

      return authUrl
    }

    this.sql`INSERT INTO mcp_grants (server_id, issuer, nonce, code_verifier, started_at, auth_url)
      VALUES (${serverId}, ${fixed.issuer}, ${nonce}, ${verifier}, ${Date.now()}, ${authUrl})
      ON CONFLICT (server_id) DO UPDATE SET nonce = excluded.nonce,
        code_verifier = excluded.code_verifier, started_at = excluded.started_at,
        auth_url = excluded.auth_url`

    return authUrl
  }

  /**
   * Finishes a fixed-client sign-in from the Worker's shared callback: checks the state, trades
   * the code for tokens and seals them. Throws with a message for the user when it can't.
   */
  async finishGrant(input: { state: string; code: string | null; error: string | null }) {
    const parsed = parseSignInState(input.state)
    const [row] = parsed
      ? this.sql<{
          issuer: string
          nonce: string | null
          code_verifier: string | null
          started_at: number | null
        }>`
          SELECT issuer, nonce, code_verifier, started_at FROM mcp_grants
          WHERE server_id = ${parsed.serverId}`
      : []

    if (!parsed || !row || row.nonce !== parsed.nonce || !row.code_verifier) {
      throw new Error("This sign-in link has expired. Connect the server again.")
    }

    if (input.error || !input.code) throw new Error("Sign-in was cancelled.")

    if (Date.now() - (row.started_at ?? 0) > SIGN_IN_WINDOW_MS) {
      await this.startGrant(parsed.serverId, parsed.nonce)

      throw new Error("This sign-in took too long. Sign in again from Settings → Connectors.")
    }

    const issuer = OAuthClientIssuer.parse(row.issuer)
    const credentials = this.oauthClients()[issuer]

    if (!credentials) throw new Error(ISSUER_SETUP[issuer])

    const tokens = await exchangeCode({
      issuer,
      credentials,
      code: input.code,
      verifier: row.code_verifier,
      redirectUri: this.grantRedirectUri(),
      now: Date.now(),
    })

    await this.saveGrant(parsed.serverId, parsed.nonce, tokens)
  }

  /** Seals a server's tokens and clears its pending sign-in. */
  private async saveGrant(serverId: string, nonce: string, tokens: GrantTokens): Promise<void> {
    const sealed = await seal(await this.key(), JSON.stringify(tokens), `mcp_grants:${serverId}`)

    // Blobs go through `sql.exec`; the agents SDK's `this.sql` rejects ArrayBuffer.
    const updated = this.ctx.storage.sql.exec(
      `UPDATE mcp_grants SET nonce = NULL, code_verifier = NULL, started_at = NULL,
        auth_url = NULL, ciphertext = ?, iv = ?, expires_at = ?
      WHERE server_id = ? AND nonce = ?`,
      sealed.ciphertext,
      sealed.iv,
      tokens.expiresAt,
      serverId,
      nonce,
    )

    if (updated.rowsWritten === 0) throw new Error("This sign-in link has expired. Connect again.")
  }

  /** Grants being refreshed now, so concurrent calls share one refresh. */
  private grantRefreshes = new Map<string, Promise<string | undefined>>()

  /**
   * A fixed-client server's access token, refreshed when it is about to expire. Undefined before
   * sign-in, or when the issuer refused the refresh (the card then asks to sign in again).
   */
  private async grantAccessToken(serverId: string): Promise<string | undefined> {
    const [row] = this.sql<{
      issuer: string
      ciphertext: ArrayBuffer | null
      iv: ArrayBuffer | null
    }>`
      SELECT issuer, ciphertext, iv FROM mcp_grants WHERE server_id = ${serverId}`

    if (!row?.ciphertext || !row.iv) return undefined

    const { plaintext, keyIndex } = await openWithAny(
      await this.openingKeys(),
      { ciphertext: row.ciphertext, iv: row.iv },
      `mcp_grants:${serverId}`,
    )
    const tokens = GrantTokens.parse(JSON.parse(plaintext))

    let expected = { ciphertext: row.ciphertext, iv: row.iv }

    if (keyIndex > 0) {
      const sealed = await seal(await this.key(), plaintext, `mcp_grants:${serverId}`)
      const updated = this.ctx.storage.sql.exec(
        "UPDATE mcp_grants SET ciphertext = ?, iv = ? WHERE server_id = ? AND ciphertext = ? AND iv = ?",
        sealed.ciphertext,
        sealed.iv,
        serverId,
        row.ciphertext,
        row.iv,
      )

      if (updated.rowsWritten === 0) return this.grantAccessToken(serverId)

      expected = sealed
    }

    if (tokens.expiresAt - REFRESH_MARGIN_MS > Date.now()) return tokens.accessToken

    const running = this.grantRefreshes.get(serverId)

    if (running) return running

    const refresh = this.refreshGrantFor(
      serverId,
      OAuthClientIssuer.parse(row.issuer),
      tokens,
      expected,
    )

    this.grantRefreshes.set(serverId, refresh)

    try {
      return await refresh
    } finally {
      this.grantRefreshes.delete(serverId)
    }
  }

  private async refreshGrantFor(
    serverId: string,
    issuer: OAuthClientIssuer,
    tokens: GrantTokens,
    expected: Pick<BrowserSiteRow, "ciphertext" | "iv">,
  ): Promise<string | undefined> {
    const credentials = this.oauthClients()[issuer]

    if (!credentials) return undefined

    try {
      const fresh = await refreshGrant({ issuer, credentials, tokens, now: Date.now() })

      const sealed = await seal(await this.key(), JSON.stringify(fresh), `mcp_grants:${serverId}`)
      const updated = this.ctx.storage.sql.exec(
        `UPDATE mcp_grants SET ciphertext = ?, iv = ?, expires_at = ?
        WHERE server_id = ? AND ciphertext = ? AND iv = ?`,
        sealed.ciphertext,
        sealed.iv,
        fresh.expiresAt,
        serverId,
        expected.ciphertext,
        expected.iv,
      )

      if (updated.rowsWritten === 0) return undefined

      return fresh.accessToken
    } catch (cause) {
      if (!(cause instanceof GrantRefusedError)) throw cause

      // Revoked or expired for good: forget the tokens and ask for a new sign-in.
      const updated = this.ctx.storage.sql.exec(
        `UPDATE mcp_grants SET ciphertext = NULL, iv = NULL, expires_at = NULL
        WHERE server_id = ? AND ciphertext = ? AND iv = ?`,
        serverId,
        expected.ciphertext,
        expected.iv,
      )

      if (updated.rowsWritten > 0) {
        const [row] = this.sql<{
          nonce: string | null
        }>`SELECT nonce FROM mcp_grants WHERE server_id = ${serverId}`

        if (!row?.nonce) await this.startGrant(serverId, null)
      }

      return undefined
    }
  }

  /** Fixed OAuth clients from the Worker's optional secrets (so not in `Env`). */
  private oauthClients(): Partial<Record<OAuthClientIssuer, OAuthClientCredentials>> {
    const clientId = hasKey(this.env, "GOOGLE_AGENT_CLIENT_ID")
      ? this.env.GOOGLE_AGENT_CLIENT_ID
      : null
    const clientSecret = hasKey(this.env, "GOOGLE_AGENT_CLIENT_SECRET")
      ? this.env.GOOGLE_AGENT_CLIENT_SECRET
      : null

    if (!isNonEmptyString(clientId) || !isNonEmptyString(clientSecret)) return {}

    return { google: { clientId, clientSecret } }
  }

  /** This user's sealing key, derived from MASTER_KEY once per instance. */
  private key(): Promise<CryptoKey> {
    this.userKey ??= deriveUserKey(this.env.MASTER_KEY, this.name)

    return this.userKey
  }

  /** The optional secret `MASTER_KEY_PREVIOUS`, set only during a rotation (so not in `Env`). */
  private previousMasterKey(): string | null {
    const previous = hasKey(this.env, "MASTER_KEY_PREVIOUS") ? this.env.MASTER_KEY_PREVIOUS : null

    return isNonEmptyString(previous) ? previous : null
  }

  /**
   * Keys that may open a stored secret, current first. During a `MASTER_KEY` rotation the old one
   * is set as the optional secret `MASTER_KEY_PREVIOUS`.
   */
  private async openingKeys(): Promise<CryptoKey[]> {
    const previous = this.previousMasterKey()

    return previous
      ? [await this.key(), await deriveUserKey(previous, this.name)]
      : [await this.key()]
  }

  /** Re-seals every secret still sealed with the previous master key. Safe to run any time. */
  private async resealOld(): Promise<void> {
    if (!this.previousMasterKey()) return

    const providers = this.sql<{ provider: ApiKeyProvider }>`SELECT provider FROM api_keys`

    for (const { provider } of providers) await this.getApiKey(provider).catch(() => null)

    const sites = this.sql<{ site: string }>`SELECT site FROM browser_sites`

    for (const { site } of sites) await this.openSite(site).catch(() => null)
  }

  @callable()
  async setApiKey(input: SetApiKeyInput): Promise<ApiKeySummary> {
    const { provider, key } = SetApiKeyInput.parse(input)
    const summary = await this.storeKey(provider, key)

    // A new key or login can see other models: drop the old lists, and fetch a CLI's list now so
    // the bot's model picker is ready by the time the user opens it.
    for (const engine of ENGINES.filter((candidate) => candidate.keyProvider === provider)) {
      this.sql`DELETE FROM model_lists WHERE engine_id = ${engine.id}`

      if (engine.kind === "cli") this.refreshModels(engine)
    }

    return summary
  }

  /**
   * A CLI rewrote its own login (it rotates its refresh token): store the new one in place of the
   * old, nothing else. DO RPC from the Sandbox after every CLI process.
   */
  async resealLogin(input: SetApiKeyInput): Promise<void> {
    const { provider, key } = SetApiKeyInput.parse(input)

    await this.storeKey(provider, key)
  }

  private async storeKey(provider: ApiKeyProvider, key: string): Promise<ApiKeySummary> {
    const sealed = await seal(await this.key(), key, `api_keys:${provider}`)
    const summary: ApiKeySummary = { provider, last4: key.slice(-4), addedAt: Date.now() }

    this.ctx.storage.sql.exec(
      `INSERT INTO api_keys (provider, ciphertext, iv, last4, added_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (provider) DO UPDATE SET
          ciphertext = excluded.ciphertext, iv = excluded.iv, last4 = excluded.last4, added_at = excluded.added_at`,
      provider,
      sealed.ciphertext,
      sealed.iv,
      summary.last4,
      summary.addedAt,
    )

    return summary
  }

  @callable()
  removeApiKey(input: RemoveApiKeyInput): void {
    const { provider } = RemoveApiKeyInput.parse(input)

    this.sql`DELETE FROM api_keys WHERE provider = ${provider}`
  }

  // ── Browser sign-ins ─────────────────────────────────────────────────

  /** Saved browser sign-ins and the bots allowed each; never their cookies. */
  @callable()
  listBrowserSites(): BrowserSite[] {
    const rows = this.sql<{
      site: string
      saved_at: number
      refreshed_at: number
      saved_by_bot: number
    }>`SELECT site, saved_at, refreshed_at, saved_by_bot FROM browser_sites ORDER BY site`

    const grants = this.sql<{
      bot_id: number
      site: string
    }>`SELECT bot_id, site FROM bot_browser_sites`

    return rows.map((row) => ({
      site: row.site,
      savedAt: row.saved_at,
      refreshedAt: row.refreshed_at,
      savedByBotId: row.saved_by_bot,
      botIds: grants.flatMap((grant) => (grant.site === row.site ? [grant.bot_id] : [])),
    }))
  }

  /** Which bots' tabs start signed in to a saved site. */
  @callable()
  setBrowserSiteBots(input: SetBrowserSiteBotsInput): void {
    const { site, botIds } = SetBrowserSiteBotsInput.parse(input)
    const known = new Set(this.sql<{ id: number }>`SELECT id FROM bots`.map((bot) => bot.id))

    if (this.sql`SELECT 1 FROM browser_sites WHERE site = ${site}`.length === 0) {
      throw new Error(`No saved sign-in for ${site}`)
    }

    this.ctx.storage.transactionSync(() => {
      this.sql`DELETE FROM bot_browser_sites WHERE site = ${site}`

      for (const botId of new Set(botIds)) {
        if (known.has(botId))
          this.sql`INSERT INTO bot_browser_sites (bot_id, site) VALUES (${botId}, ${site})`
      }
    })
  }

  /** Deletes a saved sign-in; tabs already open keep it until they close. */
  @callable()
  forgetBrowserSite(input: ForgetBrowserSiteInput): void {
    const { site } = ForgetBrowserSiteInput.parse(input)

    this.ctx.storage.transactionSync(() => {
      this.sql`DELETE FROM bot_browser_sites WHERE site = ${site}`
      this.sql`DELETE FROM browser_sites WHERE site = ${site}`
    })
  }

  /**
   * DO RPC from a BotAgent after the user finished a handoff: saves the tab's sign-in for each
   * site it went through and gives those sites to the bot. Returns the sites saved.
   */
  async saveBrowserSites(input: SaveBrowserSitesInput): Promise<string[]> {
    const { botId, sites, profile } = SaveBrowserSitesInput.parse(input)
    const captured = BrowserProfile.parse(JSON.parse(profile))
    const saved: string[] = []

    for (const site of sites) {
      const part = pickSites(captured, new Set([site]))

      if (part.cookies.length === 0 && Object.keys(part.storage).length === 0) continue

      const old = (await this.openSite(site)) ?? EMPTY_PROFILE

      await this.storeSite(site, mergeProfiles(old, part), botId)
      this.sql`INSERT OR IGNORE INTO bot_browser_sites (bot_id, site) VALUES (${botId}, ${site})`
      saved.push(site)
    }

    return saved
  }

  /** DO RPC from a BotAgent whose tab is closing: keeps the sites it was given up to date. */
  async refreshBrowserSites(input: RefreshBrowserSitesInput): Promise<void> {
    const { botId, profile } = RefreshBrowserSitesInput.parse(input)
    const current = BrowserProfile.parse(JSON.parse(profile))

    for (const site of this.botSites(botId)) {
      const part = pickSites(current, new Set([site]))

      if (part.cookies.length === 0) continue

      const old = await this.openSite(site)

      if (old) await this.storeSite(site, mergeProfiles(old, part), null)
    }
  }

  /** DO RPC from a BotAgent opening a tab: the sign-ins it may use (BrowserProfile JSON), or null. */
  async browserProfile(input: DeleteBotInput): Promise<string | null> {
    const { botId } = DeleteBotInput.parse(input)
    const profiles: BrowserProfile[] = []

    for (const site of this.botSites(botId)) {
      const profile = await this.openSite(site).catch(() => null)

      if (profile) profiles.push(profile)
    }

    if (profiles.length === 0) return null

    return JSON.stringify(tidyProfile(mergeProfiles(...profiles), Date.now()))
  }

  private botSites(botId: number): string[] {
    return this.sql<{
      site: string
    }>`SELECT site FROM bot_browser_sites WHERE bot_id = ${botId}`.map((row) => row.site)
  }

  /** A saved site's profile, or null; re-sealed with the new key during a rotation. */
  private async openSite(site: string): Promise<BrowserProfile | null> {
    const [row] = BrowserSiteRow.array().parse(
      this.sql`SELECT * FROM browser_sites WHERE site = ${site}`,
    )

    if (!row) return null

    const context = `browser_sites:${site}`

    const { plaintext, keyIndex } = await openWithAny(
      await this.openingKeys(),
      { ciphertext: row.ciphertext, iv: row.iv },
      context,
    )

    const profile = BrowserProfile.parse(JSON.parse(plaintext))

    if (keyIndex > 0) {
      const sealed = await seal(await this.key(), plaintext, context)
      const updated = this.ctx.storage.sql.exec(
        "UPDATE browser_sites SET ciphertext = ?, iv = ? WHERE site = ? AND ciphertext = ? AND iv = ?",
        sealed.ciphertext,
        sealed.iv,
        site,
        row.ciphertext,
        row.iv,
      )

      if (updated.rowsWritten === 0) return this.openSite(site)
    }

    return profile
  }

  /** Seals and writes a site's profile; `savedBy` marks a new sign-in, null only a refresh. */
  private async storeSite(site: string, profile: BrowserProfile, savedBy: number | null) {
    const now = Date.now()
    const tidy = tidyProfile(profile, now)
    const sealed = await seal(await this.key(), JSON.stringify(tidy), `browser_sites:${site}`)

    if (savedBy === null) {
      this.ctx.storage.sql.exec(
        "UPDATE browser_sites SET ciphertext = ?, iv = ?, refreshed_at = ? WHERE site = ?",
        sealed.ciphertext,
        sealed.iv,
        now,
        site,
      )

      return
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO browser_sites (site, ciphertext, iv, saved_by_bot, saved_at, refreshed_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (site) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv,
          saved_by_bot = excluded.saved_by_bot, saved_at = excluded.saved_at,
          refreshed_at = excluded.refreshed_at`,
      site,
      sealed.ciphertext,
      sealed.iv,
      savedBy,
      now,
      now,
    )
  }

  @callable()
  listApiKeys(): ApiKeySummary[] {
    return this.sql<{ provider: ApiKeyProvider; last4: string; added_at: number }>`
      SELECT provider, last4, added_at FROM api_keys ORDER BY provider`.map((row) => ({
      provider: row.provider,
      last4: row.last4,
      addedAt: row.added_at,
    }))
  }

  /** CLI models as the picker lists them. "Default" stays first. */
  private static cliModelInfo(listed: readonly AcpModel[]): ModelInfo[] {
    return [
      { id: "default", label: "Default" },
      // The CLI's own "default" entry (and its effort variants) would repeat the first row.
      ...listed.flatMap((model) =>
        model.id !== "default" && !model.id.startsWith("default[")
          ? [{ id: model.id, label: model.name }]
          : [],
      ),
    ]
  }

  /** Asks the provider (or the CLI, in the sandbox) for an engine's models right now. Slow. */
  private async fetchModels(engine: EngineProfile): Promise<ModelInfo[]> {
    if (engine.kind === "cli") {
      // A cloud sign-in lists through the sandbox; without one, ask an online runner's CLI.
      const credentials = await this.credentialsFor(engine.id).catch(() => null)

      const hasLogin =
        credentials !== null && Object.values(credentials).some((value) => Boolean(value))

      const runnerEngine = RunnerEngine.safeParse(engine.id)
      const runners = this.env.RUNNER_HUB.getByName(this.name)

      const runnerId =
        !hasLogin && runnerEngine.success ? await runners.onlineRunnerFor(runnerEngine.data) : null

      const listed =
        runnerId && runnerEngine.success
          ? await runners.listModels(runnerId, runnerEngine.data)
          : await this.env.SANDBOX.getByName(this.name).listModels(
              engine.id,
              await this.credentialsFor(engine.id),
            )

      return UserHub.cliModelInfo(listed)
    }

    return listModels(
      engine,
      { ai: this.env.AI },
      engine.keyProvider ? await this.getApiKey(engine.keyProvider) : null,
    )
  }

  private saveModels(engineId: string, models: readonly ModelInfo[]): void {
    this.sql`INSERT INTO model_lists (engine_id, models, fetched_at)
      VALUES (${engineId}, ${JSON.stringify(models)}, ${Date.now()})
      ON CONFLICT (engine_id) DO UPDATE SET models = excluded.models, fetched_at = excluded.fetched_at`
  }

  /** Refreshes one engine's list in the background; failures keep the old list. */
  private refreshModels(engine: EngineProfile): void {
    if (this.refreshing.has(engine.id)) return

    this.refreshing.add(engine.id)
    this.ctx.waitUntil(
      this.fetchModels(engine)
        .then((models) => this.saveModels(engine.id, models))
        .catch(() => undefined)
        .finally(() => this.refreshing.delete(engine.id)),
    )
  }

  /**
   * A CLI turn opened a session, which lists the models for free: keep them. DO RPC for this
   * user's BotAgents.
   */
  noteCliModels(engineId: string, listed: AcpModel[]): void {
    if (listed.length > 0) this.saveModels(engineId, UserHub.cliModelInfo(listed))
  }

  /** A CLI engine's login, opened for one sandbox call. DO RPC for this user's BotAgents only. */
  async credentialsFor(engineId: string): Promise<AcpCredentials> {
    if (engineId === "codex") {
      const codexAuth = await this.getApiKey("codex-auth")

      return { codexAuth, openaiKey: codexAuth ? null : await this.getApiKey("openai") }
    }

    if (engineId === "claude-code") {
      const claudeAuth = await this.getApiKey("claude-auth")

      return { claudeAuth, anthropicKey: claudeAuth ? null : await this.getApiKey("anthropic") }
    }

    throw new Error(`No sandbox login for engine ${engineId}`)
  }

  /** `models` with models.dev facts for `engineId` attached; unchanged when models.dev is out of reach. */
  private static async attachFacts(
    engineId: string,
    models: readonly ModelInfo[],
  ): Promise<ModelInfo[]> {
    const table = await loadModelsDev()

    return table ? withFacts(table, engineId, models) : [...models]
  }

  /**
   * models.dev facts for one model on one engine (context, inputs, price on that engine), or null
   * when models.dev does not know it. For the chat page's attach button and context ring.
   */
  @callable()
  async modelFacts(input: ModelFactsInput): Promise<ModelFacts | null> {
    const { engineId, model } = ModelFactsInput.parse(input)
    const table = await loadModelsDev()

    return table ? modelFacts(table, engineId, model) : null
  }

  /** The models an engine offers, for the bot's model picker, with models.dev facts per model. */
  @callable()
  async listModels(input: ListModelsInput): Promise<ModelInfo[]> {
    const { engineId } = ListModelsInput.parse(input)
    const engine = engineById(engineId)

    if (!engine) throw new Error(`Unknown engine: ${engineId}`)

    const [row] = this.sql<{ models: string; fetched_at: number }>`
      SELECT models, fetched_at FROM model_lists WHERE engine_id = ${engineId}`

    // Stale-while-revalidate: a saved list comes back at once; an old one is refreshed behind it.
    if (row) {
      const models = ModelInfo.array().parse(JSON.parse(row.models))
      const age = Date.now() - row.fetched_at

      // A list with nothing but "Default" is usually a CLI that was not ready: retry it soon.
      const thin = models.length <= 1 && age > 60_000

      if (age > MODEL_LIST_TTL_MS || thin) this.refreshModels(engine)

      return UserHub.attachFacts(engineId, models)
    }

    const models = await this.fetchModels(engine)

    this.saveModels(engineId, models)

    return UserHub.attachFacts(engineId, models)
  }

  /** The plaintext key, for this user's own BotAgents over DO RPC only; never a browser callable. */
  async getApiKey(provider: ApiKeyProvider): Promise<string | null> {
    const [row] = ApiKeyRow.array().parse(
      this.sql`SELECT * FROM api_keys WHERE provider = ${provider}`,
    )

    if (!row) return null

    const context = `api_keys:${provider}`

    const { plaintext, keyIndex } = await openWithAny(
      await this.openingKeys(),
      { ciphertext: row.ciphertext, iv: row.iv },
      context,
    )

    // Sealed with the previous master key (a rotation is under way): seal it again with the new one.
    if (keyIndex > 0) {
      const sealed = await seal(await this.key(), plaintext, context)

      const updated = this.ctx.storage.sql.exec(
        "UPDATE api_keys SET ciphertext = ?, iv = ? WHERE provider = ? AND ciphertext = ? AND iv = ?",
        sealed.ciphertext,
        sealed.iv,
        provider,
        row.ciphertext,
        row.iv,
      )

      if (updated.rowsWritten === 0) return this.getApiKey(provider)
    }

    return plaintext
  }

  private assignLegacyOrbs(): void {
    this.ctx.storage.transactionSync(() => {
      this.sql`DELETE FROM bot_legacy_orbs WHERE NOT EXISTS (
        SELECT 1 FROM bots WHERE bots.id = bot_legacy_orbs.bot_id AND bots.avatar = bot_legacy_orbs.source
      )`

      const rows = this.sql<{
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

        this.sql`INSERT INTO bot_legacy_orbs (bot_id, avatar, source) VALUES (${row.id}, ${JSON.stringify(avatar)}, ${row.avatar})`
        taken.push(avatar)
      }
    })
  }

  private botFromRow(row: BotRow): Bot {
    const bot = toBot(
      row,
      this.serverIdsOf(row.id),
      this.toolsOffOf(row.id),
      this.skillIdsOf(row.id),
    )

    const [assigned] = this.sql<{
      avatar: string
    }>`SELECT avatar FROM bot_legacy_orbs WHERE bot_id = ${row.id} AND source = ${row.avatar}`

    return assigned && bot.kind !== "vector"
      ? { ...bot, avatar: parseBotLook(assigned.avatar) }
      : bot
  }

  private usedBotAvatars(excludeBotId?: number): BotLook[] {
    return this.sql<{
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

  @callable()
  async greetingContext(input: GreetingContextInput): Promise<GreetingContext | null> {
    const { text } = GreetingContextInput.parse(input)

    if (!GREETING_JEV_ENABLED) return null

    let byok: string | null = null

    try {
      byok = await this.getApiKey("typesafe")
    } catch {
      jevLog("stored TypeSafe key could not be opened")

      return null
    }

    const platform = hasKey(this.env, "TYPESAFE_API_KEY") ? this.env.TYPESAFE_API_KEY : undefined
    const { key } = resolveTypeSafeKey(byok, isNonEmptyString(platform) ? platform : undefined)

    if (!key) return null

    try {
      return await classifyGreetingContext(key, text, jevLog)
    } catch (cause) {
      console.warn(`[jev] greeting context unavailable ${jevFailure(cause)}`)

      return null
    }
  }

  /**
   * Spends one platform-funded Jev preview from today's budget, if any is left. The counter lives
   * in this UserHub (one per user) and is keyed by UTC day; BYOK calls never touch it.
   */
  private platformPreviewAllowed(): boolean {
    const day = new Date().toISOString().slice(0, 10)

    return this.ctx.storage.transactionSync(() => {
      const [row] = this.sql<{ count: number }>`
        SELECT count FROM jev_preview_usage WHERE day = ${day}`

      if (!row) this.sql`INSERT INTO jev_preview_usage (day, count) VALUES (${day}, 0)`

      if (!budgetPermits(row?.count ?? 0, PLATFORM_PREVIEW_LIMIT)) return false

      this.sql`UPDATE jev_preview_usage SET count = count + 1 WHERE day = ${day}`

      return true
    })
  }

  @callable()
  async previewBotAvatar(input: PreviewBotAvatarInput): Promise<{
    avatar: OrbLook
    source: AvatarSource
  }> {
    // Old clients omit `supportsTint`: their glyphs have no tint slot, so never pick one for them.
    // A caller that actually declared the field opts in (new clients, and createBot's internal call).
    const tintDeclared = Object.hasOwn(input, "supportsTint")
    const { name, role, budgetMs, supportsTint } = PreviewBotAvatarInput.parse(input)
    const allowTint = tintDeclared && supportsTint === true

    if (!name && !role) throw new Error("Enter a name or description")

    let byok: string | null = null
    let byokUnreadable = false

    try {
      byok = await this.getApiKey("typesafe")
    } catch {
      // A stored key that cannot be opened is an account problem, not a missing key. Do not
      // silently spend the platform budget or claim there was no key.
      byokUnreadable = true
    }

    const platform = hasKey(this.env, "TYPESAFE_API_KEY") ? this.env.TYPESAFE_API_KEY : undefined
    const platformKey = isNonEmptyString(platform) ? platform : undefined
    // Avatar picks are cheap one-offs: the platform key pays when it exists.
    let { key, source: resolved } = resolveTypeSafeKey(byok, platformKey, "platform")

    // A platform-funded attempt spends the day's budget, even if Jev returns no fit or fails:
    // both outcomes still reach the paid API, so there is nothing to give back.
    const spentPlatform = resolved === "platform"
    const budgetAllowed = spentPlatform && !byokUnreadable ? this.platformPreviewAllowed() : true

    // The platform budget ran out. An uncapped BYOK key can still fund the call, so re-resolve
    // with "byok" instead of dropping the preview; that also reports the real payer.
    if (spentPlatform && !budgetAllowed && byok?.trim()) {
      const fallback = resolveTypeSafeKey(byok, platformKey, "byok")

      key = fallback.key
      resolved = fallback.source
    }

    const { callJev, state: gateState } = previewGate(byokUnreadable, resolved, budgetAllowed)

    if (byokUnreadable) jevLog("stored TypeSafe key could not be opened")

    if (spentPlatform && !budgetAllowed) jevLog("platform preview budget reached")

    let choice: Awaited<ReturnType<typeof chooseOrb>> = null
    let state: "answered" | "no-fit" | "failed" = gateState

    if (key && callJev) {
      try {
        // A caller-supplied budget cannot extend the client default.
        choice = await chooseOrb(key, name, role, jevLog, Math.min(budgetMs ?? 8000, 8000))

        if (choice === null) {
          state = "no-fit"
        }
      } catch (cause) {
        state = "failed"

        console.warn(`[jev] orb selection failed ${jevFailure(cause)}; using a stable fallback`)
      }
    }

    const source: AvatarSource = avatarSourceFor(resolved, state)
    const taken = this.usedBotAvatars()

    return {
      avatar: pickOrb(
        name,
        role,
        taken,
        choice?.family,
        choice?.finish,
        choice?.variant,
        choice?.tint,
        allowTint,
      ),
      source,
    }
  }

  @callable()
  async createBot(input: CreateBotInput): Promise<Bot> {
    const { name, role, model, avatar, avatarFinal } = CreateBotInput.parse(input)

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
        // Server-internal path: unlike old RPC clients, this call opts into tinted picks.
        supportsTint: true,
      })

      selected = preview.avatar
    }

    // Read the roster only after the await: another turn can add a bot while Jev is answering.
    // A list taken before that wait is stale and would let two bots claim the same face.
    const taken = this.usedBotAvatars()

    if (orbIsTaken(selected, taken)) {
      // A final submission is the face the client showed, so a clash is a real collision even when
      // the orb is untinted (built-in gallery previews are). Old clients omit the flag: their
      // untinted avatar is a legacy look and gets a fresh legacy-compatible identity instead.
      const legacySubmission = avatar !== undefined && "kind" in avatar && !("tint" in avatar)

      if (avatar && (avatarFinal === true || !legacySubmission)) throw new Error(ORB_TAKEN_MESSAGE)

      // An old client's untinted preview can only tell orbs apart by preset and detail, so its
      // reallocation must not introduce a tint it cannot render. Current clients keep the default.
      selected = pickTemplateOrb(name, role, taken, selected, !legacySubmission)
    }

    const look = JSON.stringify(selected)

    const [row] = BotRow.array().parse(
      this.sql`INSERT INTO bots (name, role, avatar, engine_id, model, created_at)
        VALUES (${name}, ${role}, ${look}, ${DEFAULT_ENGINE.id}, ${model ?? DEFAULT_ENGINE.defaultModel}, ${Date.now()})
        RETURNING *`,
    )

    if (!row) throw new Error("Bot insert returned no row")

    // Starting the BotAgent runs its migrations and creates thread #1.
    await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, row.id))

    return toBot(row)
  }

  /** Drafts a bot's role from the user's rough notes ("Write with AI"), on Workers AI. */
  @callable()
  async draftRole(input: DraftRoleInput): Promise<string> {
    const { name, notes } = DraftRoleInput.parse(input)

    const raw = await generateRole(
      { ai: this.env.AI, gatewayId: this.env.AI_GATEWAY_ID },
      rolePrompt({ name, notes }),
    )

    const role = cleanRole(raw)

    if (!role) throw new Error("The draft came back empty. Try again, or add a few notes first.")

    return role
  }

  @callable()
  listBots(): Bot[] {
    const rows = BotRow.array().parse(this.sql`SELECT * FROM bots ORDER BY created_at`)

    if (!rows.length) return []

    const servers = groupBotValues(
      this.sql<{ bot_id: number; server_id: string }>`
        SELECT bot_id, server_id FROM bot_mcp_servers ORDER BY bot_id, server_id`,
      (row) => row.server_id,
    )
    const tools = groupBotValues(
      this.sql<{ bot_id: number; server_id: string; tool_name: string }>`
        SELECT bot_id, server_id, tool_name FROM bot_mcp_tools_off ORDER BY bot_id, server_id, tool_name`,
      (row) => mcpToolKey(row.server_id, row.tool_name),
    )
    const skills = groupBotValues(
      this.sql<{ bot_id: number; skill_id: number }>`
        SELECT bot_id, skill_id FROM bot_skills ORDER BY bot_id, skill_id`,
      (row) => row.skill_id,
    )
    const assigned = new Map(
      this.sql<{ bot_id: number; avatar: string; source: string }>`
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
  @callable()
  updateBot(input: UpdateBotInput): Bot {
    const patch = UpdateBotInput.parse(input)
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
      (engine && engine.id !== current.engineId ? engine.defaultModel : current.model)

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

    this.ctx.storage.transactionSync(() => {
      if (changedAvatar) this.sql`DELETE FROM bot_legacy_orbs WHERE bot_id = ${patch.botId}`

      this.sql`UPDATE bots SET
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

  @callable()
  async deleteBot(input: DeleteBotInput): Promise<void> {
    const { botId } = DeleteBotInput.parse(input)

    if (this.getBot(botId)?.kind === "vector") throw new Error("Vector cannot be deleted")

    const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

    await bot.destroy()

    this.sql`DELETE FROM bot_mcp_servers WHERE bot_id = ${botId}`
    this.sql`DELETE FROM bot_mcp_tools_off WHERE bot_id = ${botId}`
    this.sql`DELETE FROM bot_skills WHERE bot_id = ${botId}`
    this.sql`DELETE FROM bot_browser_sites WHERE bot_id = ${botId}`
    this.sql`DELETE FROM room_members WHERE bot_id = ${botId}`
    this.sql`DELETE FROM inbox_threads WHERE bot_id = ${botId}`
    this.sql`DELETE FROM bot_legacy_orbs WHERE bot_id = ${botId}`
    this.sql`DELETE FROM bots WHERE id = ${botId}`
    dropBotFromTeams(this.ctx.storage, botId)
    dropBotLinkKeys(this.ctx.storage, botId)
    deleteBotDeskCards(this.ctx.storage, botId)
    this.broadcastDesk()
  }

  // ── Templates ─────────────────────────────────────────────────────────

  /** Names of the user's connected MCP servers: a directory server is connected under its id. */
  private connectedServerNames(): Set<string> {
    return new Set(Object.values(this.connectorState().servers).map((server) => server.name))
  }

  private publishedListing(published: PublishedTemplate, connected: ReadonlySet<string>) {
    const mine = published.creatorUserId === this.name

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
  @callable()
  async listTemplates(): Promise<TemplateListing[]> {
    const connected = this.connectedServerNames()
    const published = await listPublishedTemplates(this.env.DB)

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
    const taken = this.usedBotAvatars()

    return listings.map((listing) => {
      try {
        const avatar = pickTemplateOrb(listing.name, listing.role, taken, listing.avatar)

        taken.push(avatar)

        return { ...listing, avatar, hasAvatarPreview: true }
      } catch (cause) {
        if (hasKey(cause, "message") && cause.message === NO_ORBS_MESSAGE) {
          return { ...listing, hasAvatarPreview: false }
        }

        throw cause
      }
    })
  }

  /** Whether an engine can run for this user now: no key needed, or its key or sign-in is saved. */
  private engineUsable(engineId: string): boolean {
    const engine = engineById(engineId)

    if (!engine) return false

    if (!engine.keyProvider) return true

    const [row] = this.sql<{ seen: number }>`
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

    for (const bot of this.listBots()) {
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
  @callable()
  async installTemplate(input: InstallTemplateInput): Promise<InstallTemplateResult> {
    const { templateId, timezone, avatar, avatarFinal } = InstallTemplateInput.parse(input)

    const builtin = builtinTemplate(templateId)
    const template: BotTemplate | undefined =
      builtin ?? (await publishedTemplate(this.env.DB, templateId))?.template

    if (!template) throw new Error("That template is no longer available")

    // Compute the roster once: both the free-identity check and the fallback pick need the same
    // view. An explicit `avatarFinal` means the client showed this exact face, so keep it and let
    // createBot throw ORB_TAKEN_MESSAGE on a real collision. Otherwise a submitted face that is
    // still free is kept as-is (an old client's untinted preview), and only an absent or taken
    // submission falls back to the gallery's recompute from the template's original avatar.
    const taken = this.usedBotAvatars()
    const chosenAvatar =
      avatar && (avatarFinal === true || !orbIsTaken(avatar, taken))
        ? avatar
        : pickTemplateOrb(template.name, template.role, taken, template.avatar)

    const created = await this.createBot({
      name: template.name,
      role: template.role,
      avatar: chosenAvatar,
      avatarFinal,
    })

    this.updateBot({
      botId: created.id,
      starterPrompts: template.starterPrompts,
      ...this.installEngine(template.engineId, created.id),
    })

    const known = new Map(this.listSkills().map((skill) => [skill.name, skill.id]))
    const skillsAdded: string[] = []

    for (const doc of templateSkillDocs(template)) {
      const existingId = known.get(doc.name)

      if (isUndefined(existingId)) {
        const saved = this.saveSkill({ markdown: toSkillMd(doc) }, `${template.name} template`)

        skillsAdded.push(saved.name)
        this.giveSkillToBot(created.id, saved.id)
      } else {
        this.giveSkillToBot(created.id, existingId)
      }
    }

    const connected = this.connectedServerNames()
    const servers = templateServers(template.mcpServers, connected)

    const serverIds = Object.entries(this.connectorState().servers).flatMap(([id, server]) =>
      template.mcpServers.includes(server.name) ? [id] : [],
    )

    if (serverIds.length > 0) this.setBotServers({ botId: created.id, serverIds })

    const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, created.id))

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

    const bot = this.getBot(created.id)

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
  @callable()
  async publishTemplate(input: PublishTemplateInput): Promise<TemplateListing> {
    const publish = PublishTemplateInput.parse(input)
    const bot = this.getBot(publish.botId)

    if (!bot || bot.kind === "vector") throw new Error("No such bot")

    const servers = this.connectorState().servers

    const serverNames = bot.mcpServerIds.flatMap((id) => {
      const server = servers[id]

      return server ? [server.name] : []
    })

    const skills = SkillRow.array()
      .parse(
        this.sql`SELECT * FROM skills
          WHERE id IN (SELECT skill_id FROM bot_skills WHERE bot_id = ${bot.id}) ORDER BY name`,
      )
      .map((row) => ({ name: row.name, description: row.description, body: row.body }))

    const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, bot.id))
    const routines = await agent.listRoutines()
    const creator = await creatorName(this.env.DB, this.name)

    const saved = await savePublishedTemplate(this.env.DB, {
      creatorUserId: this.name,
      sourceBotId: bot.id,
      build: (id) => snapshotTemplate({ id, creator, bot, publish, skills, serverNames, routines }),
    })

    return this.publishedListing(saved, this.connectedServerNames())
  }

  /** The template the user published from this bot, or null. */
  @callable()
  async templateOfBot(input: BotTemplateInput): Promise<TemplateListing | null> {
    const { botId } = BotTemplateInput.parse(input)
    const published = await templateOfBot(this.env.DB, this.name, botId)

    return published ? this.publishedListing(published, this.connectedServerNames()) : null
  }

  /** Takes a published template out of the gallery. Only its creator can. */
  @callable()
  async unpublishTemplate(input: TemplateIdInput): Promise<void> {
    const { templateId } = TemplateIdInput.parse(input)
    const removed = await unpublishTemplate(this.env.DB, templateId, this.name)

    if (!removed) throw new Error("Only the person who published a template can unpublish it")
  }

  // ── Commitments ───────────────────────────────────────────────────────

  /** Open commitments plus the most recent closed ones, independent of the inbox's seen and done marks. */
  @callable()
  listCommitments(): Commitment[] {
    return listCommitments(this.ctx.storage)
  }

  /** Last 100 lifecycle changes for a commitment belonging to this user. */
  @callable()
  commitmentHistory(input: { id: string }): CommitmentEvent[] {
    const { id } = CommitmentIdInput.parse(input)

    getCommitment(this.ctx.storage, id)

    return commitmentHistory(this.ctx.storage, id)
  }

  /** User controls never pretend a chat dismissal resolved an obligation. */
  @callable()
  changeCommitment(input: ChangeCommitmentInput): Commitment {
    const change = ChangeCommitmentInput.parse(input)
    const result = updateCommitment(this.ctx.storage, change, null, Date.now())

    this.broadcastCommitments()

    return result.after
  }

  /** DO-only tool entry. Identity is set by BotAgent after the normal rule/approval check. */
  async botCommitment(input: BotCommitmentInput): Promise<string> {
    const { actor, command } = BotCommitmentInput.parse(input)
    const bot = this.listBots().find((candidate) => candidate.id === actor.botId)

    if (!bot) throw new Error("The responsible bot no longer exists.")

    if (command.kind === "list") {
      return JSON.stringify(listCommitments(this.ctx.storage, { botId: actor.botId }))
    }

    const snapshot = this.ctx.storage.transactionSync(() => {
      if (command.kind === "propose")
        return createCommitment(this.ctx.storage, command.input, actor, Date.now())

      const result = updateCommitment(this.ctx.storage, command.input, actor, Date.now())

      if (!result.replay && !bot.muted && commitmentNoticeNeeded(result.before, result.after))
        this.queueNotice(commitmentNotice(bot, result.after))

      return result.after
    })

    this.broadcastCommitments()
    this.kickNotifications()

    return JSON.stringify(snapshot)
  }

  // ── Desk ──────────────────────────────────────────────────────────────

  /** Every open or snoozed Desk card, then the newest closed ones. */
  @callable()
  desk(): DeskCard[] {
    return listDeskCards(this.ctx.storage)
  }

  /**
   * DO RPC from a BotAgent's `desk_post` (after its rules): stores the card, pushes it when it
   * offers actions, and tells every page. Returns the tool's output for the model.
   */
  async botDeskPost(input: BotDeskPostInput): Promise<{ ok: boolean; output: string }> {
    const post = BotDeskPostInput.parse(input)
    const bot = this.listBots().find((candidate) => candidate.id === post.botId)

    if (!bot) return { ok: false, output: "This bot no longer exists." }

    const result = postDeskCard(this.ctx.storage, post, Date.now())

    if (result.status === "capped") {
      return {
        ok: false,
        output:
          "You have posted the most cards allowed for today. Keep only what matters most: say it in your reply instead.",
      }
    }

    if (result.status === "posted") {
      if (result.card.actions.length > 0 && !bot.muted) {
        this.queueNotice(deskNotice(bot, result.card))
        this.kickNotifications()
      }

      this.broadcastDesk()
    }

    return { ok: true, output: `Posted "${result.card.title}" to the user's Desk (their Inbox).` }
  }

  /**
   * The user tapped a card's action: closes the card once, then starts the action as a turn in
   * the card's chat, allowing the action's tool once there. Reopens the card if the bot fails.
   */
  @callable()
  async actOnDeskCard(
    input: ActOnDeskCardInput,
  ): Promise<{ botId: number; threadId: number; turnId: number | null }> {
    const { cardId, actionId } = ActOnDeskCardInput.parse(input)
    const card = getDeskCard(this.ctx.storage, cardId)
    const action = card?.actions.find((candidate) => candidate.id === actionId)

    if (!card || !action) throw new Error("This card or action no longer exists.")

    if (!markActed(this.ctx.storage, cardId, actionId, Date.now())) {
      throw new Error("This card was already handled.")
    }

    this.broadcastDesk()

    try {
      const bot = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, card.botId))

      const { turnId } = await bot.deskRun({
        threadId: card.threadId,
        text: deskRunText(card, action),
        clientId: `desk-${crypto.randomUUID()}`,
        tool: action.tool ?? null,
      })

      if (turnId !== null) setActedTurn(this.ctx.storage, cardId, turnId)

      this.broadcastDesk()

      return { botId: card.botId, threadId: card.threadId, turnId }
    } catch (cause) {
      reopenDeskCard(this.ctx.storage, cardId)
      this.broadcastDesk()

      throw cause
    }
  }

  /** Dismisses a card, or snoozes it (the hub wakes at the snooze's end to show it again). */
  @callable()
  async updateDeskCard(input: UpdateDeskCardInput): Promise<void> {
    const update = UpdateDeskCardInput.parse(input)

    if (update.type === "dismiss") dismissDeskCard(this.ctx.storage, update.cardId, Date.now())
    else snoozeDeskCard(this.ctx.storage, update.cardId, update.until)

    const wakeAt = nextSnoozeEnd(this.ctx.storage, Date.now())

    if (wakeAt !== null) await this.schedule(new Date(wakeAt), "wakeDesk")

    this.broadcastDesk()
  }

  /** Scheduled at a snooze's end: pages show the card again. */
  wakeDesk(): void {
    this.broadcastDesk()
  }

  private broadcastDesk(): void {
    const message: DeskMessage = { type: "desk", cards: listDeskCards(this.ctx.storage) }

    this.broadcast(JSON.stringify(message))
  }

  private broadcastCommitments(): void {
    const message: CommitmentsMessage = { type: "commitments", items: this.listCommitments() }

    this.broadcast(JSON.stringify(message))
    // Any change can move the next check (a new schedule, a closed commitment, a pause).
    this.ctx.waitUntil(this.planChecks())
  }

  // ── Commitment checks ─────────────────────────────────────────────────

  /** The user's check settings for a commitment (instructions, schedule, paused). */
  @callable()
  setCommitmentChecks(input: SetCommitmentChecksInput): Commitment {
    const settings = SetCommitmentChecksInput.parse(input)
    const item = setCommitmentChecks(this.ctx.storage, settings, Date.now())

    this.broadcastCommitments()

    return item
  }

  /**
   * The user's edit of a commitment: title and condition, its own quiet hours, or another bot
   * taking it over. The responsible bot's chat for it is made (takeover) or renamed (new title)
   * first, so the new revision points at a chat that exists.
   */
  @callable()
  async editCommitment(input: EditCommitmentInput): Promise<Commitment> {
    const edit = EditCommitmentInput.parse(input)
    const before = getCommitment(this.ctx.storage, edit.id)
    const botId = edit.botId ?? before.botId
    const bot = this.getBot(botId)
    const reassigned = botId !== before.botId

    if (reassigned && bot?.kind !== "bot") throw new Error("Pick one of your bots to take it over.")

    const refusal = reassigned && before.checkPrompt ? checkRefusal(bot) : null

    if (refusal) throw new Error(refusal)

    const title = edit.title ?? before.title

    const chat =
      bot && (reassigned || title !== before.title)
        ? await (
            await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, bot.id))
          ).commitmentChat({ commitmentId: before.id, title })
        : null

    const item = editCommitment(this.ctx.storage, edit, chat?.threadId ?? null, Date.now())

    this.broadcastCommitments()

    return item
  }

  /** Holds a commitment's alerts until a time, or clears the snooze. */
  @callable()
  snoozeCommitment(input: SnoozeCommitmentInput): Commitment {
    const snooze = SnoozeCommitmentInput.parse(input)
    const item = snoozeCommitment(this.ctx.storage, snooze, Date.now())

    this.broadcastCommitments()

    return item
  }

  /** Runs a check now, on the revision the user saw; a check already running is reused. */
  @callable()
  checkCommitmentNow(input: CheckCommitmentNowInput): void {
    const { id, revision } = CheckCommitmentNowInput.parse(input)
    const item = getCommitment(this.ctx.storage, id)

    if (item.revision !== revision)
      throw new Error("This commitment changed. Reopen it and try again.")

    if (item.status !== "open") throw new Error("Reopen this commitment to check it.")

    const bot = this.getBot(item.botId)

    if (!bot) throw new Error("The responsible bot was deleted.")

    if (bot.paused) throw new Error(`${bot.name} is paused. Resume it to check.`)

    claimCheck(this.ctx.storage, item, Date.now())
    this.ctx.waitUntil(this.runCommitmentChecks())
  }

  /** A commitment's checks, newest first, for its detail view. */
  @callable()
  commitmentChecks(input: { id: string }): CommitmentCheck[] {
    const { id } = CommitmentIdInput.parse(input)

    getCommitment(this.ctx.storage, id)

    return checkHistory(this.ctx.storage, id)
  }

  /**
   * Scheduled (and after Check now): runs every check that is due, each on its responsible bot,
   * and applies what they report. A check whose bot did not answer stays leased and is retried.
   */
  async runCommitmentChecks(): Promise<void> {
    const checks = dueChecks(this.ctx.storage, Date.now(), (botId) => this.getBot(botId) !== null)

    try {
      await Promise.all(checks.map(async (check) => this.dispatchCheck(check)))
    } finally {
      await this.planChecks()
    }
  }

  /** One check: ask its bot to run it, then apply the report and notify when it matters. */
  private async dispatchCheck(check: CommitmentCheckRow): Promise<void> {
    const item = findCommitment(this.ctx.storage, check.commitment_id)
    const bot = this.getBot(check.bot_id)
    const refusal = checkRefusal(bot)

    if (!item || !bot || refusal) {
      const report = {
        outcome: "failed" as const,
        note: refusal ?? "The responsible bot was deleted.",
        evidence: "",
      }

      this.applyCheck(check.id, report, null)

      return
    }

    // The user paused the bot: the check is logged as skipped, counts as no failure, and the next
    // one is planned as usual.
    if (bot.paused) {
      const skipped = skipCheck(this.ctx.storage, check.id, BOT_PAUSED_NOTE, Date.now())

      if (skipped) this.broadcastCommitments()

      return
    }

    const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, bot.id))

    const run = await agent
      .runCommitmentCheck({ checkId: check.id, commitment: item })
      .catch(() => null)

    // No answer (the bot restarted, the call broke): the lease runs out and it is tried again.
    if (!run) return

    this.applyCheck(check.id, run.report, run.threadId)
  }

  /** Applies a check's report, notifies when the commitment newly needs the user or resolved. */
  private applyCheck(checkId: string, report: CommitmentReport | null, threadId: number | null) {
    const done = this.ctx.storage.transactionSync(() => {
      const result = finishCheck(this.ctx.storage, checkId, report, threadId, Date.now())
      const bot = result ? this.getBot(result.after.botId) : null

      if (result && bot && !bot.muted && commitmentNoticeNeeded(result.before, result.after)) {
        this.queueNotice(commitmentNotice(bot, result.after))
      }

      return result
    })

    if (!done) return

    this.broadcastCommitments()
    this.kickNotifications()
  }

  /** Keeps one one-shot `runCommitmentChecks` alarm at the next due check (or none). */
  private async planChecks(): Promise<void> {
    const due = nextCheckDue(this.ctx.storage)
    const now = Date.now()

    const planned = (await this.listSchedules()).filter(
      (task) => task.callback === "runCommitmentChecks",
    )

    const keep =
      due === null ? undefined : planned.find((task) => task.time * 1000 <= Math.max(due, now))

    await Promise.all(
      planned.flatMap((task) => (task === keep ? [] : [this.cancelSchedule(task.id)])),
    )

    if (due !== null && !keep)
      await this.schedule(new Date(Math.max(due, now + 1000)), "runCommitmentChecks")
  }

  // ── Inbox ─────────────────────────────────────────────────────────────

  /**
   * Everything across the user's bots that needs them, is running, or finished unseen, as the
   * user left it (pinned, snoozed, done). Bots push their part on every change (`setBotInbox`);
   * a bot not heard from since this hub started is asked once.
   */
  @callable()
  async inbox(): Promise<InboxEntry[]> {
    await this.loadInboxes()

    return this.inboxView()
  }

  /** Asks every bot not heard from since this hub started for its inbox items. */
  private async loadInboxes(): Promise<void> {
    await Promise.all(
      this.listBots().flatMap((bot) => (this.inboxes.has(bot.id) ? [] : [this.loadInbox(bot.id)])),
    )
  }

  /** Asks one bot for its inbox items. */
  private async loadInbox(botId: number): Promise<void> {
    const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(this.name, botId))

    this.inboxes.set(botId, await agent.inboxItems().catch(() => []))
  }

  /** The setup changed outside the browser (Vector): every open page refetches it. DO RPC only. */
  announceSetupChange(): void {
    const message: SetupChangedMessage = { type: "setup-changed" }

    this.broadcast(JSON.stringify(message))
  }

  /**
   * A bot's inbox changed (DO RPC from its BotAgent): store it and tell every open page. A chat
   * that just stopped working keeps its working item for `WORKING_GRACE_MS`.
   */
  setBotInbox(botId: number, items: InboxItem[]): void {
    const now = Date.now()
    const ended = endedWork(this.inboxes.get(botId) ?? [], items)

    for (const item of ended)
      this.heldWork.set(inboxThreadKey(item.botId, item.threadId), {
        item,
        until: now + WORKING_GRACE_MS,
      })

    this.inboxes.set(botId, items)
    this.broadcastInbox()

    // Once the grace runs out, the held rows give way to what the bot reported.
    if (ended.length > 0) setTimeout(() => this.broadcastInbox(), WORKING_GRACE_MS + 50)
  }

  /**
   * Pins, unpins, snoozes or marks done one chat in the inbox, and returns its state before, so
   * the browser can undo with `restoreInboxThread`.
   */
  @callable()
  async updateInboxThread(input: UpdateInboxThreadInput): Promise<InboxThreadState | null> {
    const { botId, threadId, action } = UpdateInboxThreadInput.parse(input)
    const previous = this.inboxThreadStates().get(inboxThreadKey(botId, threadId)) ?? null

    await this.writeInboxThread(botId, threadId, nextInboxThreadState(previous, action, Date.now()))

    return previous
  }

  /** Puts one chat's inbox state back exactly as given (Undo); null clears it. */
  @callable()
  async restoreInboxThread(input: RestoreInboxThreadInput): Promise<void> {
    const { botId, threadId, state } = RestoreInboxThreadInput.parse(input)

    await this.writeInboxThread(botId, threadId, state)
  }

  /** A snooze ran out (scheduled by `writeInboxThread`): show those chats again. */
  async wakeInbox(): Promise<void> {
    this.sql`UPDATE inbox_threads SET snoozed_at = NULL, snoozed_until = NULL
      WHERE snoozed_until <= ${Date.now()}`
    this.sql`DELETE FROM inbox_threads WHERE pinned_at IS NULL AND snoozed_until IS NULL
      AND done_at IS NULL`

    await this.loadInboxes()
    this.broadcastInbox()
  }

  /** Saves one chat's inbox state (null deletes it), plans its snooze's wake, and tells every page. */
  private async writeInboxThread(
    botId: number,
    threadId: number,
    state: InboxThreadState | null,
  ): Promise<void> {
    this.sql`DELETE FROM inbox_threads WHERE bot_id = ${botId} AND thread_id = ${threadId}`

    if (state) {
      this.sql`INSERT INTO inbox_threads
        (bot_id, thread_id, pinned_at, snoozed_at, snoozed_until, done_at)
        VALUES (${botId}, ${threadId}, ${state.pinnedAt}, ${state.snoozedAt},
          ${state.snoozedUntil}, ${state.doneAt})`
    }

    const wakeAt = state?.snoozedUntil ?? 0

    if (wakeAt > Date.now()) await this.schedule(new Date(wakeAt), "wakeInbox")

    this.broadcastInbox()
  }

  /** Every chat's inbox state, by `inboxThreadKey`. */
  private inboxThreadStates(): Map<string, InboxThreadState> {
    return new Map(
      InboxThreadRow.array()
        .parse(this.sql`SELECT * FROM inbox_threads`)
        .map((row) => [inboxThreadKey(row.bot_id, row.thread_id), toInboxThreadState(row)]),
    )
  }

  /**
   * The inbox as shown, from what the bots last pushed: held working items, then the user's pins,
   * snoozes and done marks. A snoozed chat that newly needs the user loses its snooze for good.
   */
  private inboxView(): InboxEntry[] {
    const now = Date.now()
    const known = new Set(this.listBots().map((bot) => bot.id))
    const reported = [...this.inboxes].flatMap(([id, list]) => (known.has(id) ? list : []))

    for (const [key, held] of this.heldWork) if (held.until <= now) this.heldWork.delete(key)

    const items = withHeldWork(
      reported,
      [...this.heldWork.values()].map((held) => held.item),
    )

    const states = this.inboxThreadStates()

    for (const { botId, threadId } of wokenThreads(items, states, now))
      this.sql`UPDATE inbox_threads SET snoozed_at = NULL, snoozed_until = NULL
        WHERE bot_id = ${botId} AND thread_id = ${threadId}`

    return applyInboxStates(items, states, now)
  }

  /** Tells every open page the whole inbox as shown. */
  private broadcastInbox(): void {
    const message: InboxMessage = { type: "inbox", items: this.inboxView() }

    this.broadcast(JSON.stringify(message))
  }

  // ── Rooms ─────────────────────────────────────────────────────────────

  @callable()
  listRooms(): Room[] {
    return RoomRow.array()
      .parse(this.sql`SELECT * FROM rooms ORDER BY created_at`)
      .map((row) => this.toRoom(row))
  }

  @callable()
  createRoom(input: CreateRoomInput): Room {
    const { name, botIds } = CreateRoomInput.parse(input)

    const [row] = RoomRow.array().parse(
      this.sql`INSERT INTO rooms (name, created_at) VALUES (${name}, ${Date.now()}) RETURNING *`,
    )

    if (!row) throw new Error("Room insert returned no row")

    this.setMembers(row.id, botIds)

    return this.toRoom(row)
  }

  @callable()
  updateRoom(input: UpdateRoomInput): Room {
    const { roomId, name, botIds } = UpdateRoomInput.parse(input)

    if (!this.getRoom(roomId)) throw new Error("No such room")

    if (name) this.sql`UPDATE rooms SET name = ${name} WHERE id = ${roomId}`

    if (botIds) this.setMembers(roomId, botIds)

    const room = this.getRoom(roomId)

    if (!room) throw new Error("No such room")

    return room
  }

  /** Deletes the room and its log. The members' "Room · …" chats stay with each bot. */
  @callable()
  async deleteRoom(input: RoomIdInput): Promise<void> {
    const { roomId } = RoomIdInput.parse(input)
    const room = await getAgentByName(this.env.ROOM_AGENT, roomAgentName(this.name, roomId))

    await room.destroy()

    this.sql`DELETE FROM room_members WHERE room_id = ${roomId}`
    this.sql`DELETE FROM rooms WHERE id = ${roomId}`
  }

  /**
   * Whether this user has the room, over DO RPC. The Worker asks before reaching a RoomAgent by
   * name, so an unknown or deleted room id never wakes an empty object that writes storage.
   */
  hasRoom(input: number): boolean {
    const roomId = RoomId.parse(input)

    return this.sql<{ id: number }>`SELECT id FROM rooms WHERE id = ${roomId}`.length > 0
  }

  /** For the room's RoomAgent over DO RPC. */
  getRoom(roomId: number): Room | null {
    const [row] = RoomRow.array().parse(this.sql`SELECT * FROM rooms WHERE id = ${roomId}`)

    return row ? this.toRoom(row) : null
  }

  /** Replaces a room's members, in the given order; ids that are not this user's bots are dropped. */
  private setMembers(roomId: number, botIds: readonly number[]): void {
    const owned = new Set(
      this.sql<{ id: number }>`SELECT id FROM bots WHERE kind = 'bot'`.map((row) => row.id),
    )

    this.sql`DELETE FROM room_members WHERE room_id = ${roomId}`

    for (const [position, botId] of [...new Set(botIds)].entries()) {
      if (owned.has(botId)) {
        this.sql`INSERT INTO room_members (room_id, bot_id, position)
          VALUES (${roomId}, ${botId}, ${position})`
      }
    }
  }

  private toRoom(row: RoomRow): Room {
    const members = this.sql<{ bot_id: number }>`
      SELECT bot_id FROM room_members WHERE room_id = ${row.id} ORDER BY position`

    return {
      id: row.id,
      name: row.name,
      botIds: members.map((member) => member.bot_id),
      createdAt: row.created_at,
    }
  }

  /**
   * Whether this user has the bot, over DO RPC. The Worker asks before reaching a BotAgent by
   * name, so an unknown or deleted bot id never wakes an empty object that writes storage.
   */
  hasBot(input: number): boolean {
    const botId = BotId.parse(input)

    return this.sql<{ id: number }>`SELECT id FROM bots WHERE id = ${botId}`.length > 0
  }

  /** For the bot's own BotAgent over DO RPC; browsers use `listBots`. */
  getBot(botId: number): Bot | null {
    const [row] = BotRow.array().parse(this.sql`SELECT * FROM bots WHERE id = ${botId}`)

    return row ? this.botFromRow(row) : null
  }
}

/** Rejects when `promise` has not settled within `ms`, so a hung RPC cannot outlive a lease. */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms)
  })

  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}
