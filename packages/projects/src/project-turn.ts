import type { ChatProject, Project } from "@kriyabot/protocol/projects"
import type { RunnerProject } from "@kriyabot/protocol/runner"

import { worktreeSlugOf } from "./worktree-names"

/**
 * Where a CLI turn works, decided from the chat's project binding, and who may work in a project.
 * Pure: the BotAgent loads the binding, the project row and the bot, and sends the result to the
 * runner.
 */

/** A turn's working folder: the bot's own, a project's, or a reason the turn cannot run. */
export type ProjectTurn =
  | { kind: "bot" }
  | { kind: "project"; project: RunnerProject }
  | { kind: "refused"; message: string }

/** The bot a turn or a new chat is for: its id, engine, and the runner it runs on (null: cloud). */
export interface ProjectBot {
  id: number
  engineId: string
  runnerId: string | null
}

/** Whether the project's settings let this bot in: its own list of bots, and of engines. */
export function projectAllows(
  project: Pick<Project, "botIds" | "engineIds">,
  bot: Pick<ProjectBot, "id" | "engineId">,
): boolean {
  const botAllowed = project.botIds === null || project.botIds.includes(bot.id)
  const engineAllowed =
    project.engineIds === null || project.engineIds.some((engine) => engine === bot.engineId)

  return botAllowed && engineAllowed
}

/**
 * Why `bot` cannot work in `project`, or null when it can: the project must be on the bot's
 * runner (the cloud has no projects), and its settings must let the bot in.
 */
export function projectRefusal(project: Project, bot: ProjectBot): string | null {
  if (!bot.runnerId) {
    return `${project.name} is a folder on one of your runners, and this bot runs in the cloud. Put the bot on that runner in its settings, or start a new chat.`
  }

  if (project.runnerId !== bot.runnerId) {
    return `${project.name} is on another runner than this bot. Put the bot on the project's runner in its settings, or start a new chat.`
  }

  if (!projectAllows(project, bot)) {
    return `${project.name}'s settings do not let this bot work in it. Change them on the project's page.`
  }

  return null
}

/**
 * Where a turn works. `binding` is the chat's project (null: the bot's folder), `project` the
 * project's row (null once deleted), and `bot` the bot whose turn it is.
 */
export function projectTurn(
  binding: ChatProject | null,
  project: Project | null,
  bot: ProjectBot,
): ProjectTurn {
  if (!binding) return { kind: "bot" }

  if (!project) {
    return {
      kind: "refused",
      message: "This chat's project was deleted. Start a new chat to keep working.",
    }
  }

  const refusal = projectRefusal(project, bot)

  if (refusal) return { kind: "refused", message: refusal }

  const place: RunnerProject = { id: project.id, path: project.path }

  if (binding.environment === "checkout") return { kind: "project", project: place }

  const slug = binding.worktreePath ? worktreeSlugOf(project.path, binding.worktreePath) : null

  if (!slug || !binding.branch) {
    return {
      kind: "refused",
      message: "This chat's worktree is not where Kriya made it. Start a new chat in the project.",
    }
  }

  place.worktree = { slug, branch: binding.branch, setupCommand: project.setupCommand }

  return { kind: "project", project: place }
}
