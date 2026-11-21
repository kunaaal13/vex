import { botAgentName } from "@vex/core/auth/access"
import { type Bot } from "@vex/core/bots/schema"
import type { ChatLinkKeysInput, LinkedChatsInput } from "@vex/core/chat/links-schema"
import { type LinkedChat } from "@vex/core/chat/links-schema"
import { engineById } from "@vex/core/engines/catalog"
import { botRunsAt, placeRefusal } from "@vex/core/projects/bot-place"
import { folderName } from "@vex/core/projects/project-path"
import { onTeam, withoutTeamMember, withTeamMember } from "@vex/core/projects/project-team"
import type {
  CreateProjectInput,
  ListDirsInput,
  ProjectIdInput,
  ProjectSettingsInput,
  ProjectTeamInput,
  StartProjectChatInput,
  UpdateProjectInput,
} from "@vex/core/projects/schema"
import { type DirListing, type Project, type ProjectChat } from "@vex/core/projects/schema"
import { branchPrefixFor, branchPrefixProblem } from "@vex/core/projects/worktree-names"
import { type RunnerSummary } from "@vex/core/protocol/runner"
import { nameOf } from "@vex/server/auth/accounts"
import { linkedChats, setChatLinkKeys } from "@vex/server/chat/chat-link-index"
import {
  deleteProject,
  insertProject,
  listProjects,
  projectById,
  saveProjectSettings,
  saveProjectTeam,
  updateProject,
} from "@vex/server/projects/project-store"
import { getAgentByName } from "agents"

/** Capabilities used by the projects workflows; SQL and storage must share the hub database. */
export interface UserHubProjectsDependencies {
  storage: DurableObjectStorage
  env: Pick<Env, "RUNNER_HUB" | "DB" | "BOT_AGENT">
  userId: string
  getBot: (botId: number) => Bot | null
  hasBot: (botId: number) => boolean
  listBots: () => Bot[]
  listRunners: () => Promise<RunnerSummary[]>
}

/** Owns the user hub’s projects workflows without depending on its transport facade. */
export class UserHubProjects {
  constructor(private readonly dependencies: UserHubProjectsDependencies) {}

  /** The user's projects, pinned first; archived ones too (the page hides them). */
  listProjects(): Project[] {
    return listProjects(this.dependencies.storage)
  }

  /**
   * Adds a folder on a runner as a project. The runner checks it first (an existing folder under
   * the user's home, symlinks resolved) and says whether it is a git repository and on which
   * branch; the project keeps the folder's real path.
   */
  async createProject(input: CreateProjectInput): Promise<Project> {
    const { runnerId, path, name } = input
    const listing = await this.dependencies.env.RUNNER_HUB.getByName(
      this.dependencies.userId,
    ).listDirs({ runnerId, path })

    // The listing of the home folder itself has no parent; a project is always inside it.
    if (listing.parent === null) {
      throw new Error("Pick a folder inside your home folder, not the home folder itself.")
    }

    // Worktree branches start with the user's name (`ada/…`), as people name their own branches.
    const userName = await nameOf(this.dependencies.env.DB, this.dependencies.userId)

    return insertProject(this.dependencies.storage, {
      name: name ?? folderName(listing.path),
      runnerId,
      path: listing.path,
      defaultBranch: listing.branch,
      branchPrefix: branchPrefixFor(userName),
      now: Date.now(),
    })
  }

  /** Renames, pins or archives a project. */
  updateProject(input: UpdateProjectInput): Project {
    const parsed = input
    const project = updateProject(this.dependencies.storage, parsed)

    if (!project) throw new Error("No such project")

    return project
  }

  /** A project's settings: the setup command its new worktrees run, and their branch prefix. */
  setProjectSettings(input: ProjectSettingsInput): Project {
    const { projectId, setupCommand, branchPrefix } = input

    const problem = branchPrefixProblem(branchPrefix)

    if (problem) throw new Error(problem)

    const project = saveProjectSettings(this.dependencies.storage, projectId, {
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
  async setProjectTeam(input: ProjectTeamInput): Promise<Project> {
    const { projectId, botId, member } = input
    const project = projectById(this.dependencies.storage, projectId)

    if (!project) throw new Error("No such project")

    if (!member) {
      return this.savedTeam(projectId, withoutTeamMember(project.botIds, botId))
    }

    const bot = this.dependencies.getBot(botId)

    if (!bot || bot.kind !== "bot") throw new Error("No such bot")

    if (engineById(bot.engineId)?.kind !== "cli") {
      throw new Error("Only Codex and Claude Code bots work in projects")
    }

    // A bot marked "Only run here" works only in projects on its own computer.
    if (!botRunsAt(bot, project.runnerId)) {
      const runners = bot.runnerId ? await this.dependencies.listRunners() : []
      const name = runners.find((runner) => runner.id === bot.runnerId)?.name ?? null

      throw new Error(placeRefusal(bot, project.runnerId, name) ?? "This bot cannot join here")
    }

    return this.savedTeam(projectId, withTeamMember(project.botIds, botId))
  }

  /** A bot's chat was bound to a project (DO RPC from its BotAgent): the bot joins the team. */
  joinProjectTeam(input: { projectId: number; botId: number }): void {
    const { projectId, botId } = input
    const project = projectById(this.dependencies.storage, projectId)

    if (!project || onTeam(project, botId)) return

    this.savedTeam(projectId, withTeamMember(project.botIds, botId))
  }

  /** A chat's link routing keys changed (DO RPC from its BotAgent); none: it follows nothing. */
  setChatLinkKeys(input: ChatLinkKeysInput): void {
    const { botId, threadId, keys } = input

    setChatLinkKeys(this.dependencies.storage, { botId, threadId }, keys)
  }

  /** The chats, of any bot, that follow an item an event names (DO RPC from a webhook's BotAgent). */
  linkedChats(input: LinkedChatsInput): LinkedChat[] {
    const { keys } = input

    return linkedChats(this.dependencies.storage, keys)
  }

  /** Saves a project's team and returns the project. */
  private savedTeam(projectId: number, botIds: readonly number[]): Project {
    const project = saveProjectTeam(this.dependencies.storage, projectId, botIds)

    if (!project) throw new Error("No such project")

    return project
  }

  /** Forgets a project; its folder stays as it is, and its chats can no longer send. */
  deleteProject(input: ProjectIdInput): void {
    const { projectId } = input

    deleteProject(this.dependencies.storage, projectId)
  }

  /** A runner's folders, for the add-project dialog (`GET /api/v1/runners/:id/dirs`). */
  listRunnerDirs(input: ListDirsInput): Promise<DirListing> {
    const parsed = input

    return this.dependencies.env.RUNNER_HUB.getByName(this.dependencies.userId).listDirs(parsed)
  }

  /**
   * A project's chats across the user's bots, newest first (`GET /api/v1/projects/:id/chats`):
   * the team and every CLI bot on the project's runner are asked for their own, so a bot taken
   * off the team still lists its chats there.
   */
  async projectChats(input: ProjectIdInput): Promise<ProjectChat[]> {
    const { projectId } = input
    const project = projectById(this.dependencies.storage, projectId)

    if (!project) throw new Error("No such project")

    const bots = this.dependencies
      .listBots()
      .filter(
        (bot) =>
          engineById(bot.engineId)?.kind === "cli" &&
          (bot.runnerId === project.runnerId || onTeam(project, bot.id)),
      )

    const lists = await Promise.all(
      bots.map(async (bot) => {
        const agent = await getAgentByName(
          this.dependencies.env.BOT_AGENT,
          botAgentName(this.dependencies.userId, bot.id),
        )

        return agent.projectChats(projectId).catch(() => [])
      }),
    )

    return lists.flat().toSorted((a, b) => b.lastAt - a.lastAt)
  }

  /**
   * "New chat in project": a new chat of one of the user's CLI bots on the project's runner, bound
   * to it. Returns the chat, for the app to open.
   */
  async startProjectChat(
    input: StartProjectChatInput,
  ): Promise<{ botId: number; threadId: number }> {
    const { projectId, botId, environment } = input

    if (!this.dependencies.hasBot(botId)) throw new Error("No such bot")

    const agent = await getAgentByName(
      this.dependencies.env.BOT_AGENT,
      botAgentName(this.dependencies.userId, botId),
    )
    const threadId = await agent.startProjectChat({ projectId, environment })

    return { botId, threadId }
  }

  /** One project for a BotAgent's turn or chat, over DO RPC; null once deleted. */
  projectFor(input: number): Project | null {
    const projectId = input

    return projectById(this.dependencies.storage, projectId)
  }
}
