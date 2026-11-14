import { engineById } from "@kriyabot/engines/catalog"
import { botRunsAt } from "@kriyabot/projects/bot-place"
import { onTeam } from "@kriyabot/projects/project-team"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { ChatProject, Project } from "@kriyabot/protocol/projects"
import type { RunnerSummary } from "@kriyabot/protocol/runner"

/** Whether a runner is new enough to work in projects (its `projects` capability). */
export function runnerTakesProjects(runner: Pick<RunnerSummary, "capabilities">): boolean {
  return runner.capabilities.includes("projects")
}

/** Whether a bot can work in a project: a CLI engine on one of the user's runners. */
export function botTakesProjects(bot: Pick<Bot, "engineId" | "runnerId">): boolean {
  return engineById(bot.engineId)?.kind === "cli" && bot.runnerId !== null
}

/** Whether a bot can work in a project's folder at all: a CLI bot on its runner, project live. */
function botReachesProject(bot: Pick<Bot, "engineId" | "runnerId">, project: Project): boolean {
  if (!botTakesProjects(bot) || project.archived) return false

  return project.runnerId === bot.runnerId
}

/**
 * Whether a bot may start a chat from a project's page: a Codex or Claude Code bot on its team,
 * project live. The chat runs on the project's computer wherever the bot itself runs, unless the
 * bot only runs at its own place.
 */
export function botFitsProject(
  bot: Pick<Bot, "id" | "engineId" | "runnerId" | "runsOnly">,
  project: Project,
): boolean {
  if (engineById(bot.engineId)?.kind !== "cli" || project.archived) return false

  return onTeam(project, bot.id) && botRunsAt(bot, project.runnerId)
}

/**
 * The projects a bot's chat can pick: live and on the bot's runner. Picking one puts the bot on
 * that project's team, so the team does not narrow the list.
 */
export function projectsForBot(
  projects: readonly Project[],
  bot: Pick<Bot, "engineId" | "runnerId">,
): Project[] {
  return projects.filter((project) => botReachesProject(bot, project))
}

/** A project's team as bots, in the team's order; bots deleted since are left out. */
export function teamBots(project: Pick<Project, "botIds">, bots: readonly Bot[]): Bot[] {
  return project.botIds.flatMap((id) => bots.find((bot) => bot.id === id) ?? [])
}

/**
 * Where a bot stands for a project's Add bot list: it can join, is on the team, runs on an API
 * model, or only runs somewhere other than the project's computer (`elsewhere`).
 */
export type TeamChoice = "add" | "member" | "api" | "elsewhere"

/**
 * Whether a bot can join a project's team, is on it, or cannot: any Codex or Claude Code bot can
 * (its chats there run on the project's computer) unless it only runs at a place other than that
 * computer; a bot on an API model never works in folders.
 */
export function teamChoice(project: Project, bot: Bot): TeamChoice {
  if (onTeam(project, bot.id)) return "member"

  if (engineById(bot.engineId)?.kind !== "cli") return "api"

  return botRunsAt(bot, project.runnerId) ? "add" : "elsewhere"
}

/** The branch a project chat works on: its worktree's, else the project's checked-out branch. */
export function chatBranch(chat: ChatProject, project: Project | undefined): string | null {
  return chat.branch ?? project?.defaultBranch ?? null
}
