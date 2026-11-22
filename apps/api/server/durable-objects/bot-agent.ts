import type { HtmlView } from "@vex/core/attachments/html-view-schema"
import type { AttachmentRef } from "@vex/core/attachments/schema"
import { parseBotAgentName } from "@vex/core/auth/access"
import type { ScreenInput } from "@vex/core/browser/schema"
import { type BrowserScreen } from "@vex/core/browser/schema"
import type { BotAnswerInput, BotRequestInput } from "@vex/core/chat/delegation-schema"
import type {
  HistoryInput,
  HistoryAfterInput,
  ChangesPatch,
  ChangesPatchInput,
  SubscribeInput,
  ToolCallInput,
} from "@vex/core/chat/history-schema"
import {
  type HistoryPage,
  type HistoryAfterPage,
  type ThreadReplay,
  type ToolCallDetail,
} from "@vex/core/chat/history-schema"
import type { LinkChatInput, SetAutoFixInput } from "@vex/core/chat/links-schema"
import type { ChatMessage } from "@vex/core/chat/messages"
import type { QueuedItemInput, UpdateQueuedInput } from "@vex/core/chat/queue-schema"
import { type ThreadQueue } from "@vex/core/chat/queue-schema"
import type {
  BranchThreadInput,
  MessageTrailInput,
  NextPrompt,
  NextPromptInput,
  OpenSideChatInput,
  PinInput,
  RenameThreadInput,
  RevertFilesInput,
  UndoRevertFilesInput,
  SendInput,
  StopTurnInput,
  ThreadIdInput,
} from "@vex/core/chat/schema"
import { type PinnedMessage, type ThreadSummary } from "@vex/core/chat/schema"
import type {
  GuestOpinion,
  GuestOpinionInput,
  SecondOpinion,
  StartSecondOpinionInput,
} from "@vex/core/chat/second-opinion-schema"
import type { CommitmentChatInput, RunCommitmentCheckInput } from "@vex/core/commitments/schema"
import { type CommitmentCheckRun } from "@vex/core/commitments/schema"
import type { DeskRunInput } from "@vex/core/desk/schema"
import { type CliCommands } from "@vex/core/engines/commands-schema"
import type { RestoreResult } from "@vex/core/engines/events"
import type { SetLimitResumeInput } from "@vex/core/engines/limit-schema"
import { type UsageLimit } from "@vex/core/engines/limit-schema"
import type { MarkSeenInput } from "@vex/core/inbox/schema"
import { type InboxItem } from "@vex/core/inbox/schema"
import type { MemoryHistoryInput, RestoreMemoryInput } from "@vex/core/memory/history-schema"
import { type MemoryRevision } from "@vex/core/memory/history-schema"
import type { DeleteMemoryInput, MemoryPathInput, WriteMemoryInput } from "@vex/core/memory/schema"
import { type MemoryFileSummary } from "@vex/core/memory/schema"
import type { ConnectAppBlock } from "@vex/core/plugins/schema"
import type {
  ChatEnvironment,
  ChatGitInput,
  GitResult,
  ProjectChat,
  RemoveChatWorktreeInput,
  SetChatProjectInput,
  SetChatRunnerInput,
  WorktreeRemoval,
} from "@vex/core/projects/schema"
import type { ListPermissionAuditsInput, PermissionAudit } from "@vex/core/protocol/permissions"
import type {
  RoutineIdInput,
  SaveRoutineInput,
  SetRoutinePausedInput,
} from "@vex/core/routines/schema"
import { type Routine } from "@vex/core/routines/schema"
import type { AnswerInput } from "@vex/core/rules/schema"
import type { LinkEventInput, LinkEventResult } from "@vex/core/triggers/item-events"
import type {
  CreateWebhookInput,
  UpdateWebhookInput,
  WebhookIdInput,
  WebhookSigningInput,
} from "@vex/core/triggers/schema"
import { type CreatedWebhook, type Webhook } from "@vex/core/triggers/schema"
import type { DeliveryHeaders } from "@vex/core/triggers/webhooks"
import type {
  ProvideSecretInput,
  ReplaceSecretInput,
  SecretNameInput,
} from "@vex/core/vault/schema"
import { type SecretSummary } from "@vex/core/vault/schema"
import type { BotDiagnostics } from "@vex/core/vector/snapshot"
import { disconnectBlockedAccount } from "@vex/server/auth/workos"
import { AccountAccess, isDisabled } from "@vex/server/usage/monthly-turns"
import { Agent, type Connection, type ConnectionContext } from "agents"

import { closeSessionSockets } from "../transport/agent-sockets"
import {
  SocketSessionTarget,
  authorizeAgentMessage,
  sessionCallable as callable,
  agentSessionReady,
  agentSessionTags,
  agentUpgradeLive,
  broadcastToAgentSessions,
  closeAgentSessions,
} from "../transport/agents"
import { commitmentChat, runCommitmentCheck } from "./bot-agent/automation/commitments"
import {
  listRoutines,
  pauseRoutine,
  removeRoutine,
  repairRoutineRuns,
  runRoutine,
  runRoutineAfterLimit,
  runRoutineNow,
  saveRoutine,
} from "./bot-agent/automation/routines"
import { runWebhookDelivery } from "./bot-agent/automation/webhook-backlog"
import {
  createWebhook,
  editWebhook,
  listWebhooks,
  removeWebhook,
  rotateWebhook,
  setWebhookSigning,
  webhookDelivery,
  type WebhookStatus,
} from "./bot-agent/automation/webhooks"
import { roomMessage, roomThread } from "./bot-agent/collaboration/bots"
import {
  botAnswer,
  botRequest,
  deliverAnswer,
  expireDelegation,
  relayDelegations,
  repairAnswerDeliveries,
  repairBotRequests,
  runBotRequest,
} from "./bot-agent/collaboration/delegation"
import {
  closeSecondOpinion,
  continueSecondOpinion,
  guestOpinion,
  repairSecondOpinions,
  runSecondOpinion,
  secondOpinionState,
  startSecondOpinion,
} from "./bot-agent/collaboration/second-opinion"
import {
  dropChatLink,
  linkChat,
  linkEvent,
  setChatAutoFix,
  unlinkChat,
} from "./bot-agent/conversation/chat-links"
import {
  archiveChat,
  attachmentIds,
  branchChat,
  changesPatch as changesPatchOf,
  chatList,
  chatTranscript,
  history,
  historyAfter,
  messageTrail,
  newChat,
  renameChat,
  send,
  staleChats,
  subscribe,
  toolCall,
} from "./bot-agent/conversation/chats"
import { botInboxItems, markChatSeen } from "./bot-agent/conversation/inbox"
import { pinFromUser, pinsOf, unpinFromUser } from "./bot-agent/conversation/pins"
import {
  bringBack,
  expireSideChat,
  nextPrompt,
  openSideChat,
} from "./bot-agent/conversation/side-chats"
import { cliCommandsOf } from "./bot-agent/execution/commands"
import { deskRun } from "./bot-agent/execution/desk-actions"
import { type EdgeRetryPayload, retryEdgeBlock } from "./bot-agent/execution/edge-retry"
import {
  dismissLimit,
  limitState,
  resumeAfterLimit,
  setLimitResume,
} from "./bot-agent/execution/limits"
import { steer, stop, stopThread, unqueue, updateQueued } from "./bot-agent/execution/queue"
import { drainQueue } from "./bot-agent/execution/queue-admission"
import {
  listQueue,
  removeQueueItem,
  resumeQueue,
  stopDisplayedQueueTurn,
} from "./bot-agent/execution/queue-state"
import { backgroundTurn, chatTurn, onStart } from "./bot-agent/execution/turns"
import { type BotHost, initialState, type ScheduledPayloads } from "./bot-agent/host"
import { mcpMessage } from "./bot-agent/mcp"
import {
  deleteMemoryFile,
  memoryFileList,
  memoryHistory,
  readMemoryFile,
  restoreMemory,
  reviewMemory,
  writeMemoryFile,
} from "./bot-agent/memory"
import { hasOpenPermissionRequest } from "./bot-agent/permission-conversation"
import { listBotPermissionAudits } from "./bot-agent/permissions"
import { liveView, onRequest, screen } from "./bot-agent/tools/browser"
import { answer, expireCard, hasOpenCard, remindCard } from "./bot-agent/tools/cards"
import { gatewayRequest } from "./bot-agent/tools/dispatch"
import {
  deleteSecret,
  listSecrets,
  provideSecret,
  replaceSecret,
  verifyBotCredentialRotation,
} from "./bot-agent/tools/secrets"
import { diagnostics } from "./bot-agent/vector"
import { revertFiles, undoRevertFiles } from "./bot-agent/workspace/checkpoints"
import {
  chatGit,
  draftCommitMessage,
  projectChats,
  removeChatWorktree,
  setChatProject,
  setChatRunner,
  startProjectChat,
} from "./bot-agent/workspace/projects"
import { cancelOrphanSchedules } from "./schedules"

/** One per bot (instance name = userId:botId): the event log, its projections, and turns. */
export class BotAgent extends Agent<Env> {
  /** What this bot's area modules work with (`bot-agent/host.ts`). */
  private readonly host: BotHost
  private accessInstance: AccountAccess | undefined

  override async fetch(request: Request): Promise<Response> {
    await this.lifecycle.start()

    return this.ctx.blockConcurrencyWhile(async () => {
      const owner = parseBotAgentName(this.name)

      if (!owner) return new Response("Unauthorized", { status: 401 })

      const disabled = await isDisabled(this.env, owner.userId)

      if (disabled) return new Response("Unauthorized", { status: 401 })

      const current = await agentUpgradeLive(this.env, owner.userId, request)

      if (!current) return new Response("Unauthorized", { status: 401 })

      const response = await super.fetch(request)
      const blocked = await isDisabled(this.env, owner.userId)

      if (!blocked) return response

      await this.disconnectAccount()

      return new Response("Unauthorized", { status: 401 })
    })
  }

  /** The owner's account-policy verdict, memoized for this socket's per-message path. */
  private access(userId: string): AccountAccess {
    return (this.accessInstance ??= new AccountAccess(this.env, userId))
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

    const owner = parseBotAgentName(this.name)

    if (!owner || (await this.access(owner.userId).disabled(Date.now()))) {
      if (owner) this.ctx.waitUntil(disconnectBlockedAccount(this.env, owner.userId))

      socket.close(1008, "Account disabled")

      return
    }

    const signedIn = await authorizeAgentMessage(
      this.env,
      owner.userId,
      socket,
      this.ctx.getTags(socket),
    )

    if (!signedIn) return

    await this.lifecycle.webSocketMessage(socket, message)
  }

  /** Closes this bot's sockets after their session ended; running turns continue. */
  async disconnectSessions(input: SocketSessionTarget): Promise<void> {
    const target = SocketSessionTarget.parse(input)
    const owner = parseBotAgentName(this.name)

    if (owner) await closeAgentSessions(this.env, owner.userId, this.getConnections(), target)
  }

  /** Closes sockets and stops running turns when the user's account is disabled. */
  async disconnectAccount(): Promise<void> {
    try {
      closeSessionSockets(this.getConnections(), 1008, "Account disabled")
    } finally {
      const threads = new Set([...this.host.state.running.values()].map((turn) => turn.threadId))

      for (const controller of this.host.state.turnStops.values()) controller.abort()

      await Promise.all(
        [...threads].map((threadId) => stopThread(this.host, threadId).catch(() => undefined)),
      )
    }
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)

    // The instance name is only known once the Agent sets it, so the host reads it when asked.
    const nameOf = () => this.name

    this.host = {
      get name() {
        return nameOf()
      },
      env,
      storage: ctx.storage,
      state: initialState(),
      sql: (strings, ...values) => this.sql(strings, ...values),
      schedule: async (when, callback, payload) => {
        await this.schedule(when, callback, payload)
      },
      broadcast: (message, without) => this.broadcast(message, without),
      getConnections: (tag) => this.getConnections(tag),
      waitUntil: (promise) => ctx.waitUntil(promise),
      runTurn: (threadId, turnId, queued) => chatTurn(this.host, threadId, turnId, queued),
      backgroundTurn: (input) => backgroundTurn(this.host, input),
      drainQueue: (threadId) => drainQueue(this.host, threadId),
    }
  }

  override onStart(): void {
    onStart(this.host)
    repairRoutineRuns(this.host)
    repairBotRequests(this.host)
    repairAnswerDeliveries(this.host)
    this.ctx.waitUntil(repairSecondOpinions(this.host))
    this.ctx.waitUntil(cancelOrphanSchedules(this))
  }

  @callable()
  listRoutines(): Routine[] {
    return listRoutines(this.host)
  }

  /** Creates a routine (with its own chat) or changes one, and schedules its next run. */
  @callable()
  async saveRoutine(input: SaveRoutineInput): Promise<Routine> {
    return saveRoutine(this.host, input)
  }

  @callable()
  async setRoutinePaused(input: SetRoutinePausedInput): Promise<Routine> {
    return pauseRoutine(this.host, input)
  }

  /** Deletes a routine; its chat stays, with its past runs. */
  @callable()
  deleteRoutine(input: RoutineIdInput): void {
    return removeRoutine(this.host, input)
  }

  /** Runs a routine now, outside its schedule. Returns the chat it runs in. */
  @callable()
  runRoutineNow(input: RoutineIdInput) {
    return runRoutineNow(this.host, input)
  }

  /**
   * Scheduled: one run of a routine. An alarm whose `at` is no longer the routine's `next_at` (it was
   * edited, paused or deleted since) does nothing. The next run is scheduled before this one starts.
   */
  async runRoutine(payload: { id: number; at: number }): Promise<void> {
    return runRoutine(this.host, payload)
  }

  /** Scheduled: a routine's run, again, once the usage limit that stopped it has reset. */
  async runRoutineAfterLimit(payload: ScheduledPayloads["runRoutineAfterLimit"]): Promise<void> {
    return runRoutineAfterLimit(this.host, payload)
  }

  @callable()
  listWebhooks(): Webhook[] {
    return listWebhooks(this.host)
  }

  /**
   * Creates a webhook with its own chat. The URL path, and the signing secret when `signed`, are
   * returned this once; only the URL secret's hash is kept.
   */
  @callable()
  async createWebhook(input: CreateWebhookInput): Promise<CreatedWebhook> {
    return createWebhook(this.host, input)
  }

  /** A new secret: the old URL stops working. Returns the new path, shown once. */
  @callable()
  async rotateWebhook(input: WebhookIdInput): Promise<CreatedWebhook> {
    return rotateWebhook(this.host, input)
  }

  /**
   * Requires signed deliveries with a new signing secret (returned this once; any earlier one stops
   * working), or stops requiring them.
   */
  @callable()
  setWebhookSigning(input: WebhookSigningInput): CreatedWebhook {
    return setWebhookSigning(this.host, input)
  }

  /** Changes a webhook's name, instruction or filters. */
  @callable()
  updateWebhook(input: UpdateWebhookInput): Webhook {
    return editWebhook(this.host, input)
  }

  /** Deletes a webhook and its deliveries log; its chat stays, with past deliveries. */
  @callable()
  deleteWebhook(input: WebhookIdInput): void {
    return removeWebhook(this.host, input)
  }

  /**
   * One delivery from `/hooks/...` (DO RPC from the Worker entry, which checked size and method
   * and picked the headers). Answers with an HTTP status (see `webhookDelivery` in
   * `bot-agent/automation/webhooks.ts`); every answer but 404 is logged.
   */
  async webhookDelivery(
    hookId: number,
    secret: string,
    delivery: { body: ArrayBuffer; headers: DeliveryHeaders },
  ): Promise<WebhookStatus> {
    return webhookDelivery(this.host, hookId, secret, delivery)
  }

  /**
   * Another bot of the same user hands this one a task (DO RPC from its `message_bot`). It runs
   * later as a background turn in a chat for that bot, and the answer goes back with `botAnswer`.
   * `attachments` are files the asking bot handed over; each is checked against R2 again.
   */
  async botRequest(input: BotRequestInput): Promise<void> {
    return botRequest(this.host, input)
  }

  /** The answer to a task this bot handed out (DO RPC); the asking chat continues once all are in. */
  async botAnswer(input: BotAnswerInput): Promise<void> {
    return botAnswer(this.host, input)
  }

  /** Scheduled: answers one waiting request from another bot, or tries again when its chat is busy. */
  async runBotRequest(payload: { id: string }): Promise<void> {
    return runBotRequest(this.host, payload)
  }

  /** Scheduled: a handed-out task with no answer by its deadline ends as blocked. */
  async expireDelegation(payload: { taskId: string }): Promise<void> {
    return expireDelegation(this.host, payload)
  }

  /** Scheduled: the answers to one turn's handed-out tasks go into its chat, once all are in. */
  /** Scheduled: starts a webhook delivery that waited for its chat to finish a reply. */
  async runWebhookDelivery(payload: { clientId: string }): Promise<void> {
    return runWebhookDelivery(this.host, payload)
  }

  /** Scheduled: hands a settled request's answer to the bot that asked, retried until it lands. */
  async deliverAnswer(payload: { id: string }): Promise<void> {
    return deliverAnswer(this.host, payload)
  }

  async relayDelegations(payload: { turnId: number }): Promise<void> {
    return relayDelegations(this.host, payload)
  }

  /** The chat's open second opinion, if any (the composer strip). */
  @callable()
  secondOpinionState(input: ThreadIdInput): SecondOpinion | null {
    return secondOpinionState(this.host, input)
  }

  /** Brings a guest into the chat: another bot, or this one on another engine or model. */
  @callable()
  async startSecondOpinion(input: StartSecondOpinionInput): Promise<SecondOpinion> {
    return startSecondOpinion(this.host, input)
  }

  /** Another round of the chat's second opinion, or the same one again after a failed answer. */
  @callable()
  async continueSecondOpinion(input: ThreadIdInput): Promise<void> {
    return continueSecondOpinion(this.host, input)
  }

  /** Ends the chat's second opinion; its conclusions follow in the chat. */
  @callable()
  async closeSecondOpinion(input: ThreadIdInput): Promise<void> {
    return closeSecondOpinion(this.host, input)
  }

  /** Scheduled: a second opinion's next step (the guest's answer, or its conclusions). */
  async runSecondOpinion(payload: { id: number }): Promise<void> {
    return runSecondOpinion(this.host, payload)
  }

  /**
   * Another bot's chat asks this one for a second opinion (DO RPC): one read-only round in
   * "Second opinion · <host>", on the engine and model asked for. Returns the answer.
   */
  async guestOpinion(input: GuestOpinionInput): Promise<GuestOpinion> {
    return guestOpinion(this.host, input)
  }

  /** The chat this bot answers a room in ("Room · <name>"), made on first use and renamed with the room. */
  roomThread(room: { id: number; name: string }): number {
    return roomThread(this.host, room)
  }

  /**
   * A room's turn for this bot (DO RPC from its RoomAgent): `text` is what the room said since this
   * bot last spoke. Runs in the room's chat here as a normal turn, so asks open approval cards the
   * room page shows, and returns the reply; null when that chat is busy or this message already ran.
   * `attachments` are the room's files this bot has not seen; each is checked against R2 again.
   * The answer carries the files the bot shared and the views it rendered in that turn.
   */
  async roomMessage(
    room: { id: number; name: string },
    text: string,
    clientId: string,
    attachments: readonly AttachmentRef[] = [],
  ): Promise<{ text: string; files: AttachmentRef[]; views: HtmlView[] } | null> {
    return roomMessage(this.host, room, text, clientId, attachments)
  }

  @callable()
  listMemoryFiles(): MemoryFileSummary[] {
    return memoryFileList(this.host)
  }

  @callable()
  readMemoryFile(input: MemoryPathInput) {
    return readMemoryFile(this.host, input)
  }

  /**
   * Writes a memory file from the memory page, unless it changed since the editor loaded it
   * (`expectedRev`); the bot reads it from its next turn. The change goes into the file's history.
   */
  @callable()
  writeMemoryFile(input: WriteMemoryInput): void {
    return writeMemoryFile(this.host, input)
  }

  /** Deletes a memory file the user saw at `expectedRev`; its history keeps every version. */
  @callable()
  deleteMemoryFile(input: DeleteMemoryInput): void {
    return deleteMemoryFile(this.host, input)
  }

  /** Memory history: who changed which file, when, and from which chat; newest first. */
  @callable()
  memoryHistory(input: MemoryHistoryInput): MemoryRevision[] {
    return memoryHistory(this.host, input)
  }

  /** Restores a version of a memory file as a new one (a deleted version deletes the file). */
  @callable()
  restoreMemory(input: RestoreMemoryInput): void {
    return restoreMemory(this.host, input)
  }

  @callable()
  listThreads(): ThreadSummary[] {
    return chatList(this.host)
  }

  /** The slash commands the bot's CLI offered at its last session, for the composer's `/` menu. */
  @callable()
  async cliCommands(): Promise<CliCommands | null> {
    return cliCommandsOf(this.host)
  }

  /** Pinned messages across every chat of this bot, newest pin first. */
  @callable()
  pins(): PinnedMessage[] {
    return pinsOf(this.host)
  }

  /** Pins a message (by its seq) to the header's pin list; every tab gets the new list. */
  @callable()
  pinMessage(input: PinInput): PinnedMessage {
    return pinFromUser(this.host, input)
  }

  @callable()
  unpinMessage(input: PinInput): void {
    return unpinFromUser(this.host, input)
  }

  /** Opens a new, empty chat; every tab gets the new list. */
  @callable()
  createThread(): ThreadSummary {
    return newChat(this.host)
  }

  @callable()
  renameThread(input: RenameThreadInput): void {
    return renameChat(this.host, input)
  }

  /**
   * "Branch from here": a new chat holding this one's turns up to and including `turnId`, to try
   * another direction. Refused while a reply is being written; a repeated request returns the same
   * branch. A CLI bot starts the branch in a new session, from the handoff summary.
   */
  @callable()
  branchThread(input: BranchThreadInput): ThreadSummary {
    return branchChat(this.host, input)
  }

  /**
   * `/btw`: forks a chat through its newest finished turn into a side chat and asks `text` there,
   * while the chat itself keeps working. A repeated request returns the same side chat.
   */
  @callable()
  openSideChat(input: OpenSideChatInput): Promise<ThreadSummary> {
    return openSideChat(this.host, input)
  }

  /** "Bring back": a short note of what a side chat found joins the chat it came from. */
  @callable()
  bringBack(input: ThreadIdInput): Promise<void> {
    return bringBack(this.host, input)
  }

  /** Scheduled: archives a side chat idle for a day, or looks again later. */
  async expireSideChat(payload: { threadId: number }): Promise<void> {
    return expireSideChat(this.host, payload)
  }

  /** The composer's suggested next prompt after a chat's newest finished turn. */
  @callable()
  nextPrompt(input: NextPromptInput): Promise<NextPrompt> {
    return nextPrompt(this.host, input)
  }

  /**
   * "Revert files": a CLI bot's folder back to before the first turn from `fromTurnId` on that
   * changed files, on the runner or in the sandbox. Refused while a turn runs.
   */
  @callable()
  revertFiles(input: RevertFilesInput): Promise<RestoreResult> {
    return revertFiles(this.host, input)
  }

  /** Undoes the last "Revert files": the folder goes back to how it was just before it. */
  @callable()
  undoRevertFiles(input?: UndoRevertFilesInput): Promise<RestoreResult> {
    return undoRevertFiles(this.host, input)
  }

  /**
   * Binds a chat without messages to a project on the bot's runner (or back to the bot's folder):
   * its CLI turns then work in the project folder. Fixed once the first message is sent.
   */
  @callable()
  setChatProject(input: SetChatProjectInput): Promise<void> {
    return setChatProject(this.host, input)
  }

  /**
   * Sets where a CLI chat without messages runs: the cloud, one of the user's computers, or where
   * the bot runs (null). Lets go of a project not on that computer. Fixed once the first message is
   * sent.
   */
  @callable()
  setChatRunner(input: SetChatRunnerInput): Promise<void> {
    return setChatRunner(this.host, input)
  }

  /**
   * Removes a worktree chat's worktree on its runner, and its branch when git calls it merged; the
   * app offers it when a worktree chat is deleted.
   */
  @callable()
  removeChatWorktree(input: RemoveChatWorktreeInput): Promise<WorktreeRemoval> {
    return removeChatWorktree(this.host, input)
  }

  /**
   * A git action the user clicked in a project chat's Changes drawer (status, commit, push, open a
   * pull request), run in that chat's folder on the bot's runner.
   */
  @callable()
  chatGit(input: ChatGitInput): Promise<GitResult> {
    return chatGit(this.host, input)
  }

  /** A commit message for a project chat's uncommitted changes, for the user to edit. */
  @callable()
  draftCommitMessage(input: ThreadIdInput): Promise<string> {
    return draftCommitMessage(this.host, input)
  }

  /** This bot's chats in one project, for the project page (DO RPC from the UserHub). */
  projectChats(input: number): ProjectChat[] {
    return projectChats(this.host, input)
  }

  /** "New chat in project": a new chat bound to it; returns its id (DO RPC from the UserHub). */
  startProjectChat(input: {
    projectId: number
    environment?: ChatEnvironment | undefined
  }): Promise<number> {
    return startProjectChat(this.host, input)
  }

  /** Hides a chat. A running turn in it must finish first. The last visible chat is replaced. */
  @callable()
  async archiveThread(input: ThreadIdInput): Promise<void> {
    archiveChat(this.host, input)
    // archiveChat parsed the input; an archived chat stops following its item.
    await dropChatLink(this.host, input.threadId)
  }

  /** Links a chat to a GitHub pull request or issue, or a Linear issue, by its address. */
  @callable()
  linkChat(input: LinkChatInput): Promise<void> {
    return linkChat(this.host, input)
  }

  /** Stops a chat following its pull request or issue. */
  @callable()
  unlinkChat(input: ThreadIdInput): Promise<void> {
    return unlinkChat(this.host, input)
  }

  /** Turns a linked pull request's Auto-fix CI on or off. */
  @callable()
  setChatAutoFix(input: SetAutoFixInput): void {
    return setChatAutoFix(this.host, input)
  }

  /**
   * An event about the pull request or issue one of this bot's chats follows (DO RPC from the
   * BotAgent whose webhook got it): the chat's tag updates, and the chat may wake.
   */
  linkEvent(input: LinkEventInput): Promise<LinkEventResult> {
    return linkEvent(this.host, input)
  }

  /**
   * Replays a thread for a browser, compacted: from `fromSeq` 0 only its latest turns (`history`
   * pages older ones), else the events after `fromSeq`. Live events then arrive as `events`
   * broadcasts; the reply's `cursor` is the newest seq it covers.
   */
  @callable()
  subscribe(input: SubscribeInput): ThreadReplay {
    return subscribe(this.host, input)
  }

  /** The turns before `beforeTurn`, about a window's worth, compacted like a replay. */
  @callable()
  history(input: HistoryInput): HistoryPage {
    return history(this.host, input)
  }

  /** The turns after a historical turn, about a window's worth. */
  @callable()
  historyAfter(input: HistoryAfterInput): HistoryAfterPage {
    return historyAfter(this.host, input)
  }

  /** Short previews of all messages in a chat for its navigation rail. */
  @callable()
  messageTrail(input: MessageTrailInput): ChatMessage[] {
    return messageTrail(this.host, input)
  }

  /** One change set's patches, for the Changes panel (replays leave them out). */
  @callable()
  changesPatch(input: ChangesPatchInput): ChangesPatch {
    return changesPatchOf(this.host, input)
  }

  /** One tool call's whole input and result, for a chip whose events carried previews. */
  @callable()
  toolCall(input: ToolCallInput): ToolCallDetail {
    return toolCall(this.host, input)
  }

  /**
   * Starts a turn answering `text` and its files, or queues it while a turn runs (it starts when
   * the thread is free). Repeating a `clientId` returns what it already did.
   */
  @callable()
  async send(input: SendInput): Promise<{ turnId: number | null }> {
    return send(this.host, input, "composer")
  }

  /**
   * Chats with nothing new since `before` (DO RPC for Vector's tidy-up), leaving out the chats a
   * room or a routine writes in, since those must stay.
   */
  staleChats(before: number): { id: number; title: string; lastAt: number }[] {
    return staleChats(this.host, before)
  }

  /**
   * Facts for diagnosing this bot (DO RPC for Vector's `bot_diagnose`): each routine with its last
   * runs, the latest errors in its chats, and usage limits still in force.
   */
  diagnostics(): BotDiagnostics {
    return diagnostics(this.host)
  }

  /**
   * Every file id this bot's chats, queue and shared files refer to (DO RPC for the upload sweep).
   */
  attachmentIds(): string[] {
    return attachmentIds(this.host)
  }

  /** A chat's latest finished messages, oldest first. DO RPC for the MCP tools. */
  chatTranscript(threadId: number, limit: number): { role: string; text: string }[] {
    return chatTranscript(this.host, threadId, limit)
  }

  /**
   * A message from an MCP client: into `threadId`, or the client's own chat
   * ("MCP · <client>"). Queued when the chat is busy. Waits up to `MCP_WAIT_MS` for the reply.
   */
  async mcpMessage(input: {
    threadId: number | null
    text: string
    clientId: string
    client: string
  }): Promise<{
    threadId: number
    reply: string | null
    status: "replied" | "working" | "queued"
  }> {
    return mcpMessage(this.host, input)
  }

  /**
   * DO RPC from the UserHub: runs one commitment check as a background turn in the commitment's own
   * chat ("Tracking · …"), at most once per `checkId` (a retry finds the same turn), and returns
   * what the bot reported (null if nothing). The turn may only read and `commitment_report`.
   */
  async runCommitmentCheck(input: RunCommitmentCheckInput): Promise<CommitmentCheckRun> {
    return runCommitmentCheck(this.host, input)
  }

  /** DO RPC from the UserHub: this bot's chat for a commitment it takes over or that was renamed. */
  commitmentChat(input: CommitmentChatInput) {
    return commitmentChat(this.host, input)
  }

  /**
   * DO RPC from the UserHub: the user tapped a Desk card's action. Posts its text in the card's
   * chat as the user and lets the action's tool run once in the turn that answers it.
   */
  async deskRun(input: DeskRunInput): Promise<{ turnId: number | null }> {
    return deskRun(this.host, input)
  }

  /** What this bot puts in the user's inbox. DO RPC from the UserHub. */
  inboxItems(): InboxItem[] {
    return botInboxItems(this.host)
  }

  /** The user read a chat up to `seq`; its replies so far leave the inbox. */
  @callable()
  markSeen(input: MarkSeenInput): void {
    return markChatSeen(this.host, input)
  }

  /** The thread's queued messages, and whether the queue waits for the user. */
  @callable()
  listQueue(input: ThreadIdInput): ThreadQueue {
    return listQueue(this.host, input)
  }

  /** Stops the running turn; queued messages wait until the user resumes or steers. */
  @callable()
  async stop(input: ThreadIdInput): Promise<void> {
    return stop(this.host, input)
  }

  /** False if the displayed turn is no longer active. Older desktops use the legacy Stop. */
  @callable()
  async stopDisplayedTurn(input: StopTurnInput): Promise<boolean> {
    return stopDisplayedQueueTurn(this.host, input, (threadId) => stopThread(this.host, threadId))
  }

  /** Sends a queued message now: it moves to the front and the running turn stops for it. */
  @callable()
  async steer(input: QueuedItemInput): Promise<void> {
    return steer(this.host, input)
  }

  @callable()
  unqueue(input: QueuedItemInput): void {
    return unqueue(this.host, input)
  }

  /** Discards an unconfirmed steer without enabling the client's Undo/resend action. */
  @callable()
  discardHeldSteer(input: QueuedItemInput): void {
    removeQueueItem(this.host, input, true)
  }

  /** Rewrites a queued message that has not started; refused once it has. */
  @callable()
  updateQueued(input: UpdateQueuedInput): void {
    return updateQueued(this.host, input)
  }

  /** Lets a paused queue run again. */
  @callable()
  async resumeQueue(input: ThreadIdInput): Promise<void> {
    return resumeQueue(this.host, input)
  }

  /** The chat's current usage limit, if it hit one. */
  @callable()
  limitState(input: ThreadIdInput): UsageLimit | null {
    return limitState(this.host, input)
  }

  /** Whether the bot carries on by itself when the chat's limit lifts. */
  @callable()
  setLimitResume(input: SetLimitResumeInput): void {
    return setLimitResume(this.host, input)
  }

  /** Forgets the chat's limit (the user will retry or switch engines themselves). */
  @callable()
  dismissLimit(input: ThreadIdInput): void {
    return dismissLimit(this.host, input)
  }

  /** Scheduled: the limit lifted. Unless the user turned it off, the bot picks up where it stopped. */
  async resumeAfterLimit(payload: { threadId: number; resetsAt: number }): Promise<void> {
    return resumeAfterLimit(this.host, payload)
  }

  /** Scheduled: a turn the vendor's edge blocked carries on, unless the user already moved on. */
  async retryEdgeBlock(payload: EdgeRetryPayload): Promise<void> {
    return retryEdgeBlock(this.host, payload)
  }

  /**
   * One MCP JSON-RPC message from `/gw/mcp`, for a turn the caller's token names. The entry has
   * verified the token; the turn must still be running here. Returns the JSON response, or null
   * for a notification. DO RPC only.
   */
  async gatewayRequest(turnId: number, body: string): Promise<string | null> {
    return gatewayRequest(this.host, turnId, body)
  }

  /** Settles an open approval card. `always` also saves an allow rule for the tool's action class. */
  @callable()
  async answer(input: AnswerInput): Promise<ConnectAppBlock | void> {
    return answer(this.host, input)
  }

  /**
   * The user's answer to a `request_secret` card: the value is sealed into `secrets` and the bot
   * carries on. It never enters the event log; the card shows only that it was saved.
   */
  @callable()
  async provideSecret(input: ProvideSecretInput): Promise<SecretSummary> {
    return provideSecret(this.host, input)
  }

  /** The bot's stored secrets: names, origins and placements, never values. */
  @callable()
  listSecrets(): SecretSummary[] {
    return listSecrets(this.host)
  }

  /** Checks this bot's secret rotation without returning the record names or values. */
  verifyCredentialRotation() {
    return verifyBotCredentialRotation(this.host)
  }

  /** A new value for a stored secret (bot settings); its origin and placement stay. */
  @callable()
  async replaceSecret(input: ReplaceSecretInput): Promise<SecretSummary> {
    return replaceSecret(this.host, input)
  }

  @callable()
  deleteSecret(input: SecretNameInput): void {
    return deleteSecret(this.host, input)
  }

  /** Recent plain-English permission audits, for the bot's settings history. */
  @callable()
  listPermissionAudits(input: ListPermissionAuditsInput): PermissionAudit[] {
    return listBotPermissionAudits(this.host, input)
  }

  /** Scheduled when a card opens; closes it as `expired` if nobody answered. */
  expireCard(payload: { cardId: string }): void {
    return expireCard(this.host, payload)
  }

  /** Scheduled: a card still open hours later gets one more push, replacing the first. */
  async remindCard(payload: { cardId: string }): Promise<void> {
    return remindCard(this.host, payload)
  }

  /** DO-only delivery preflight: an answered/expired card must not produce a delayed push. */
  hasOpenCard(input: { cardId: string }): boolean {
    return hasOpenCard(this.host, input)
  }

  /** DO-only check that a conversational permission request can still be answered. */
  hasOpenPermissionRequest(input: { threadId: number; requestId: string; displayedSeq: number }) {
    return hasOpenPermissionRequest(this.host, input)
  }

  /** A Live View link to the chat's tab, for the handoff card. Expires unopened after 5 minutes. */
  @callable()
  async liveView(input: ScreenInput): Promise<{ url: string }> {
    return liveView(this.host, input)
  }

  /** The Agent's screen for a chat: its tab's newest frame, or null when no tab is open. */
  @callable()
  screen(input: ScreenInput): BrowserScreen | null {
    return screen(this.host, input)
  }

  /** `GET …/screenshots/<id>.jpg`: a browser screenshot. The Worker entry checked the owner. */
  override async onRequest(request: Request): Promise<Response> {
    return onRequest(this.host, request)
  }

  /**
   * Background memory review: one tool-less Workers AI call reads the chats since the last review
   * and MEMORY.md, and proposes entries to add, update or forget (`@vex/core/tools/memory-review`).
   * The user's own lines never change. Saved as one revision by "system"; a failed call waits for
   * the next threshold.
   */
  async reviewMemory(): Promise<void> {
    return reviewMemory(this.host)
  }
}
