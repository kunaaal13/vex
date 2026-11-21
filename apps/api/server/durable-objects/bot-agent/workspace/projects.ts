import { parseBotAgentName } from "@vex/core/auth/access"
import type { Bot } from "@vex/core/bots/schema"
import { ThreadIdInput } from "@vex/core/chat/schema"
import { engineById } from "@vex/core/engines/catalog"
import { cleanCommitMessage, commitMessagePrompt } from "@vex/core/engines/commit-messages"
import { placeRefusal } from "@vex/core/projects/bot-place"
import { chatRunnerFor, chatRunnerId, withChatRunner } from "@vex/core/projects/chat-runner"
import {
  type ProjectBot,
  projectPlaceRefusal,
  type ProjectTurn,
  projectTurn,
} from "@vex/core/projects/project-turn"
import {
  ChatGitInput,
  type ChatProject,
  type GitResult,
  type ProjectChat,
  ProjectId,
  RemoveChatWorktreeInput,
  SetChatProjectInput,
  SetChatRunnerInput,
  StartProjectChatInput,
  type WorktreeRemoval,
} from "@vex/core/projects/schema"
import { chatSlug, worktreeBranch, worktreePath } from "@vex/core/projects/worktree-names"
import { RunnerEngine, type RunnerProject } from "@vex/core/protocol/runner"
import { socketError } from "@vex/core/protocol/socket-error"
import { workersAiText } from "@vex/engines/summary-gen"
import { openCards } from "@vex/server/chat/card-queries"
import { chatLinkIdentityMatches, chatLinkOf } from "@vex/server/chat/chat-link-store"
import { archiveThread, listThreads, openTurnOf } from "@vex/server/chat/thread-store"
import {
  bindChatProject,
  bindChatRunner,
  type ChatPlacement,
  chatPlacementMatches,
  chatPlacementOf,
  chatProjectOf,
  chatRunnerOf,
  queueChatPlacement,
  setChatBranch,
  toChatProject,
  toChatRunner,
} from "@vex/server/projects/chat-project-store"
import { getAgentByName } from "agents"
import type { z } from "zod"

import { linkFromGit } from "../conversation/chat-links"
import { newChat } from "../conversation/chats"
import { publishThreads } from "../conversation/events"
import type { BotHost } from "../host"

/** Project chats: binding a chat to a project, and where its CLI turns work. */

/** `startProjectChat` over DO RPC from the UserHub: the bot is this one. */
const BotProjectChatInput = StartProjectChatInput.omit({ botId: true })

/** This bot's chats in one project, newest first, for the project page (DO RPC from the hub). */
export function projectChats(host: BotHost, input: number): ProjectChat[] {
  const projectId = ProjectId.parse(input)
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const waiting = new Set(openCards(host.storage).map((card) => card.thread_id))

  return listThreads(host.storage).flatMap((thread) => {
    if (thread.project?.projectId !== projectId) return []

    return [
      {
        botId: owner.botId,
        threadId: thread.id,
        title: thread.title,
        lastAt: thread.lastAt,
        environment: thread.project.environment,
        branch: thread.project.branch,
        running: openTurnOf(host.storage, thread.id) !== null,
        waiting: waiting.has(thread.id),
      },
    ]
  })
}

/**
 * "New chat in project" (DO RPC from the hub): a new chat bound to the project, or nothing when
 * the bot cannot work there. Returns the chat's id.
 */
export async function startProjectChat(
  host: BotHost,
  input: z.input<typeof BotProjectChatInput>,
): Promise<number> {
  const { projectId, environment } = BotProjectChatInput.parse(input)
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const [stored, project] = await Promise.all([hub.getBot(owner.botId), hub.projectFor(projectId)])

  if (!stored || !project) throw socketError("not_found", "That project or bot no longer exists")

  await refusePlace(host, owner.userId, stored, project.runnerId)

  const thread = newChat(host)

  // A bot that runs in the cloud or on another computer works in the project from its computer:
  // the new chat runs there, so any Codex or Claude Code bot on the team can start one.
  bindChatRunner(host.storage, thread.id, chatRunnerFor(project.runnerId, runnerOf(stored)), false)

  try {
    await setChatProject(host, { threadId: thread.id, projectId, environment })
  } catch (cause) {
    archiveThread(host.storage, thread.id)
    publishThreads(host)

    throw cause
  }

  return thread.id
}

/** The runner a bot's CLI turns run on, or null for the cloud sandbox (or an API engine). */
export function runnerOf(bot: Bot): string | null {
  const profile = engineById(bot.engineId)
  const onRunner = profile?.kind === "cli" && RunnerEngine.safeParse(profile.id).success

  return onRunner ? bot.runnerId : null
}

/**
 * Refuses (with words to show) when a bot marked "Only run here" would run a chat at `target` (a
 * runner id, null for the cloud): anywhere but its own place.
 */
async function refusePlace(
  host: BotHost,
  userId: string,
  bot: Bot,
  target: string | null,
): Promise<void> {
  const own = runnerOf(bot)

  if (placeRefusal({ ...bot, runnerId: own }, target, null) === null) return

  const runners = own ? await host.env.RUNNER_HUB.getByName(userId).listRunners() : []
  const name = runners.find((runner) => runner.id === own)?.name ?? null
  const refusal = placeRefusal({ ...bot, runnerId: own }, target, name)

  if (refusal) throw socketError("invalid_input", refusal)
}

/** The bot as one chat runs it: on the runner (or the cloud) the chat picked, else its own. */
export function chatBot(host: BotHost, threadId: number, bot: Bot): Bot {
  return withChatRunner(bot, chatRunnerOf(host.storage, threadId))
}

/** The bot as the project rules see it: its id, engine, and the runner its CLI turns run on. */
function projectBot(bot: Bot): ProjectBot {
  return { id: bot.id, engineId: bot.engineId, runnerId: runnerOf(bot) }
}

/** Where a chat's CLI turns work: the bot's folder, its project's folder, or why they cannot. */
export async function chatWorkFolder(
  host: BotHost,
  userId: string,
  threadId: number,
  bot: Bot,
): Promise<ProjectTurn> {
  const binding = chatProjectOf(host.storage, threadId)

  if (!binding) return { kind: "bot" }

  const hub = await getAgentByName(host.env.USER_HUB, userId)
  const project = await hub.projectFor(binding.projectId)

  return projectTurn(binding, project, projectBot(bot))
}

/**
 * Binds a chat to a project (or back to the bot's folder, its Home) before its first message.
 * Only CLI bots on a runner can work in a project, and only one on that runner; archived projects
 * take no new chats. A bound bot joins the project's team.
 */
export async function setChatProject(host: BotHost, input: SetChatProjectInput): Promise<void> {
  const pick = SetChatProjectInput.parse(input)

  return queueChatPlacement(host.state.placementWrites, pick.threadId, () =>
    applyChatProject(host, pick),
  )
}

async function applyChatProject(
  host: BotHost,
  { threadId, projectId, environment }: z.output<typeof SetChatProjectInput>,
): Promise<void> {
  const owner = parseBotAgentName(host.name)
  let binding: ChatProject | null = null

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

  if (projectId !== null) {
    const stored = await hub.getBot(owner.botId)
    const project = await hub.projectFor(projectId)

    if (!stored || !project) throw socketError("not_found", "That project or bot no longer exists")

    // A chat may have picked its place before the bot was marked "Only run here".
    await refusePlace(host, owner.userId, stored, project.runnerId)

    // The project must be on the runner this chat runs on, which may not be the bot's own.
    const bot = chatBot(host, threadId, stored)

    if (project.archived) {
      throw socketError("invalid_input", `${project.name} is archived. Unarchive it first.`)
    }

    // Binding puts the bot on the team, so only the place is checked here.
    const refusal = projectPlaceRefusal(project, projectBot(bot))

    if (refusal) throw socketError("invalid_input", refusal)

    binding = { projectId, environment, worktreePath: null, branch: null }

    if (environment === "worktree") {
      if (project.defaultBranch === null) {
        throw socketError(
          "invalid_input",
          `${project.name} is not a git repository, so it has no worktrees. Work in the folder instead.`,
        )
      }

      // Named now, so the chat shows its branch before the runner makes it on the first turn.
      const slug = chatSlug(bot.name, bot.id, threadId)

      binding.worktreePath = worktreePath(project.path, slug)
      binding.branch = worktreeBranch(project.branchPrefix, slug)
    }
  }

  const refused = bindChatProject(host.storage, threadId, binding)

  if (refused === "missing") throw socketError("not_found", "No such chat")

  if (refused === "started") {
    throw socketError(
      "busy",
      "A chat's project is set before its first message. Start a new chat to pick another.",
    )
  }

  if (binding) await hub.joinProjectTeam({ projectId: binding.projectId, botId: owner.botId })

  publishThreads(host)
}

/**
 * Sets where a CLI chat runs before its first message: the cloud, one of the user's runners, or
 * (null) wherever the bot runs. A project that is not on the new runner is let go, since a project
 * is a folder on one computer.
 */
export async function setChatRunner(host: BotHost, input: SetChatRunnerInput): Promise<void> {
  const pick = SetChatRunnerInput.parse(input)

  return queueChatPlacement(host.state.placementWrites, pick.threadId, () =>
    applyChatRunner(host, pick),
  )
}

async function applyChatRunner(
  host: BotHost,
  { threadId, runner }: z.output<typeof SetChatRunnerInput>,
): Promise<void> {
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const stored = await hub.getBot(owner.botId)
  const profile = stored ? engineById(stored.engineId) : undefined

  if (!stored) throw socketError("not_found", "This bot no longer exists")

  if (profile?.kind !== "cli" || !RunnerEngine.safeParse(profile.id).success) {
    throw socketError("invalid_input", "Only Codex and Claude Code bots can run on a computer")
  }

  await refusePlace(host, owner.userId, stored, chatRunnerId(runner, stored.runnerId))

  if (runner?.kind === "runner") {
    const runners = await host.env.RUNNER_HUB.getByName(owner.userId).listRunners()

    if (!runners.some((item) => item.id === runner.runnerId)) {
      throw socketError("not_found", "That computer is no longer connected. Pick another.")
    }
  }

  const binding = chatProjectOf(host.storage, threadId)
  const runnerId = runnerOf(withChatRunner(stored, runner))
  const project = binding ? await hub.projectFor(binding.projectId) : null
  const refused = bindChatRunner(host.storage, threadId, runner, project?.runnerId !== runnerId)

  if (refused === "missing") throw socketError("not_found", "No such chat")

  if (refused === "started") {
    throw socketError(
      "busy",
      "Where a chat runs is set before its first message. Start a new chat to pick another.",
    )
  }

  publishThreads(host)
}

/** Resolves Git's runner and folder from a single local placement snapshot. */
async function gitPlace(
  host: BotHost,
  threadId: number,
  noPlaceMessage?: string,
): Promise<{ userId: string; runnerId: string; project: RunnerProject; placement: ChatPlacement }> {
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const placement = chatPlacementOf(host.storage, threadId)

  if (!placement) throw socketError("not_found", noPlaceMessage ?? "No such chat")

  try {
    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
    const stored = await hub.getBot(owner.botId)

    if (!stored) throw socketError("not_found", "This bot no longer exists")

    const binding = toChatProject(placement)
    const bot = withChatRunner(stored, toChatRunner(placement))
    const project = binding ? await hub.projectFor(binding.projectId) : null
    const place = projectTurn(binding, project, projectBot(bot))
    const runnerId = runnerOf(bot)

    if (place.kind === "refused") throw socketError("not_found", place.message)

    if (place.kind !== "project" || !runnerId) {
      throw socketError("not_found", noPlaceMessage ?? "Git actions are for chats in a project")
    }

    return { userId: owner.userId, runnerId, project: place.project, placement }
  } catch (cause) {
    requireGitPlacement(host, threadId, placement)

    throw cause
  }
}

function requireIdleChat(
  host: BotHost,
  threadId: number,
  action: "switch branches" | "remove the worktree",
): void {
  if (openTurnOf(host.storage, threadId)) {
    throw socketError("busy", `Wait for the reply to finish, then ${action}`)
  }
}

const WORKSPACE_CHANGED = "This chat's workspace changed. Check its project and try again."

function requireGitPlacement(host: BotHost, threadId: number, placement: ChatPlacement): void {
  if (!chatPlacementMatches(host.storage, threadId, placement)) {
    throw socketError("busy", WORKSPACE_CHANGED)
  }
}

/** A late read must not update the chat or be cached as the current Git status. */
function requireGitStatusCurrent(
  host: BotHost,
  threadId: number,
  placement: ChatPlacement,
  branch: string | null,
): void {
  requireGitPlacement(host, threadId, placement)

  if (chatProjectOf(host.storage, threadId)?.branch !== branch) {
    throw socketError("busy", WORKSPACE_CHANGED)
  }
}

/**
 * A git action the user clicked in a project chat's Changes drawer (status, commit, push, open a
 * pull request), run on the bot's runner in the chat's folder only. No card: the click is the
 * user's own act.
 */
export async function chatGit(host: BotHost, input: ChatGitInput): Promise<GitResult> {
  const { threadId, action } = ChatGitInput.parse(input)

  // A switch under a running reply would move the files the CLI is editing.
  if (action.kind === "switch") requireIdleChat(host, threadId, "switch branches")

  const { userId, runnerId, project, placement } = await gitPlace(host, threadId)
  const runner = host.env.RUNNER_HUB.getByName(userId)

  requireGitPlacement(host, threadId, placement)

  if (action.kind === "switch") requireIdleChat(host, threadId, "switch branches")

  const link = action.kind === "status" ? chatLinkOf(host.storage, threadId) : null
  const result = await runner.runGit({ runnerId, project, action })

  // A read can fail safely, but do not report an already committed action as failed.
  if (action.kind === "status") requireGitStatusCurrent(host, threadId, placement, placement.branch)
  else if (!chatPlacementMatches(host.storage, threadId, placement)) return result

  const currentBranch = chatProjectOf(host.storage, threadId)?.branch

  // The chat shows the branch its folder is on; keep it in step with what git reports.
  if (currentBranch !== result.status.branch) {
    setChatBranch(host.storage, threadId, result.status.branch)
    publishThreads(host)
  }

  if (action.kind === "status" && !chatLinkIdentityMatches(host.storage, threadId, link)) {
    return result
  }

  // An open pull request for the branch (or one Open PR just made) becomes the chat's tag.
  await linkFromGit(host, threadId, result).catch(() => undefined)

  if (action.kind === "status") {
    requireGitStatusCurrent(host, threadId, placement, result.status.branch)
  }

  return result
}

/**
 * After a finished turn in a project chat: one quiet git status, so a branch the bot pushed or a
 * pull request it opened gets linked to the chat without the user opening the git controls.
 * Chats outside a project, and any failure (runner offline, no git), are left alone.
 */
export async function refreshChatGit(host: BotHost, threadId: number): Promise<void> {
  if (!chatProjectOf(host.storage, threadId)) return

  await chatGit(host, { threadId, action: { kind: "status" } }).catch(() => undefined)
}

/**
 * A commit message for what a project chat's folder has not committed yet, from one cheap Workers
 * AI call over the files and the diff; the files named plainly when the call fails.
 */
export async function draftCommitMessage(host: BotHost, input: ThreadIdInput): Promise<string> {
  const { threadId } = ThreadIdInput.parse(input)
  const { userId, runnerId, project, placement } = await gitPlace(host, threadId)
  const runner = host.env.RUNNER_HUB.getByName(userId)
  const requireDraftPlacement = () => {
    requireGitPlacement(host, threadId, placement)

    if (chatProjectOf(host.storage, threadId)?.branch !== placement.branch) {
      throw socketError("busy", WORKSPACE_CHANGED)
    }
  }

  requireDraftPlacement()

  const { status } = await runner.runGit({
    runnerId,
    project,
    action: { kind: "status" },
  })

  requireDraftPlacement()

  if (status.files.length === 0) throw socketError("not_found", "There is nothing to commit")

  const raw = await workersAiText(
    { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
    commitMessagePrompt(status.files, status.patch),
    // Room for the model's reasoning as well as the message (see `NEXT_PROMPT_TOKENS`).
    { purpose: "commit-message", maxOutputTokens: 1_000 },
  ).catch(() => "")

  requireDraftPlacement()

  return cleanCommitMessage(raw, status.files)
}

/**
 * Removes a worktree chat's worktree on its runner, and its branch when git calls it merged (the
 * app offers it when the chat is deleted). The chat keeps its history; sending again in it, or in
 * a branch of it, makes the worktree again from the branch if that is still there.
 */
export async function removeChatWorktree(
  host: BotHost,
  input: RemoveChatWorktreeInput,
): Promise<WorktreeRemoval> {
  const { threadId, deleteBranch } = RemoveChatWorktreeInput.parse(input)

  requireIdleChat(host, threadId, "remove the worktree")

  const noWorktree = "This chat has no worktree"

  const { userId, runnerId, project, placement } = await gitPlace(host, threadId, noWorktree)

  requireGitPlacement(host, threadId, placement)

  if (!project.worktree) throw socketError("not_found", noWorktree)

  const runner = host.env.RUNNER_HUB.getByName(userId)

  requireIdleChat(host, threadId, "remove the worktree")

  return runner.removeWorktree({
    runnerId,
    project: { ...project, worktree: project.worktree },
    deleteBranch,
  })
}
