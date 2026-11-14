import { engineById } from "@kriyabot/engines/catalog"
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

/** Whether a bot may start a chat from a project's page: on its runner and on its team. */
export function botFitsProject(
  bot: Pick<Bot, "id" | "engineId" | "runnerId">,
  project: Project,
): boolean {
  return botReachesProject(bot, project) && onTeam(project, bot.id)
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

/** The bots "Add bot" offers: Codex and Claude Code bots on the project's runner, not on its team. */
export function botsToAdd(project: Project, bots: readonly Bot[]): Bot[] {
  return bots.filter(
    (bot) =>
      bot.kind === "bot" &&
      botTakesProjects(bot) &&
      bot.runnerId === project.runnerId &&
      !onTeam(project, bot.id),
  )
}

/** The branch a project chat works on: its worktree's, else the project's checked-out branch. */
export function chatBranch(chat: ChatProject, project: Project | undefined): string | null {
  return chat.branch ?? project?.defaultBranch ?? null
}
