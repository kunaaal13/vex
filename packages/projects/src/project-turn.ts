import type { ChatProject, Project } from "@kriyabot/protocol/projects"
import type { RunnerProject } from "@kriyabot/protocol/runner"

import { onTeam } from "./project-team"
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

/** Whether the project lets this bot in: the bot is on its team. */
export function projectAllows(
  project: Pick<Project, "botIds">,
  bot: Pick<ProjectBot, "id">,
): boolean {
  return onTeam(project, bot.id)
}

/**
 * Why `bot` cannot work in `project` at all, or null when it can: the project must be on the
 * bot's runner (the cloud has no projects). Binding a chat checks only this, since binding puts
 * the bot on the team.
 */
export function projectPlaceRefusal(project: Project, bot: ProjectBot): string | null {
  if (!bot.runnerId) {
    return `${project.name} is a folder on one of your runners, and this bot runs in the cloud. Put the bot on that runner in its settings, or start a new chat.`
  }

  if (project.runnerId !== bot.runnerId) {
    return `${project.name} is on another runner than this bot. Put the bot on the project's runner in its settings, or start a new chat.`
  }

  return null
}

/**
 * Why `bot` cannot take a turn in `project`, or null when it can: the project must be on the
 * bot's runner, and the bot on its team.
 */
export function projectRefusal(project: Project, bot: ProjectBot): string | null {
  const place = projectPlaceRefusal(project, bot)

  if (place) return place

  if (!projectAllows(project, bot)) {
    return `This bot is no longer on ${project.name}'s team. Add it back on the project's page, or start a new chat.`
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
