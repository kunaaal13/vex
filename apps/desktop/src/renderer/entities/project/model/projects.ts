import { engineById } from "@kriyabot/engines/catalog"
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

/** The projects a bot can start a chat in: not archived, on the bot's runner. */
export function projectsForBot(
  projects: readonly Project[],
  bot: Pick<Bot, "engineId" | "runnerId">,
): Project[] {
  if (!botTakesProjects(bot)) return []

  return projects.filter((project) => !project.archived && project.runnerId === bot.runnerId)
}

/** The branch a project chat works on: its worktree's, else the project's checked-out branch. */
export function chatBranch(chat: ChatProject, project: Project | undefined): string | null {
  return chat.branch ?? project?.defaultBranch ?? null
}
