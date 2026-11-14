import type { ChatProject, Project } from "@kriyabot/protocol/projects"
import type { RunnerProject } from "@kriyabot/protocol/runner"

/**
 * Where a CLI turn works, decided from the chat's project binding. Pure: the BotAgent loads the
 * binding, the project row and where the bot runs, and sends the result to the runner.
 */

/** A turn's working folder: the bot's own, a project's, or a reason the turn cannot run. */
export type ProjectTurn =
  | { kind: "bot" }
  | { kind: "project"; project: RunnerProject }
  | { kind: "refused"; message: string }

/**
 * Where a turn works. `binding` is the chat's project (null: the bot's folder), `project` the
 * project's row (null once deleted), and `runnerId` the runner the bot's turns run on (null: the
 * cloud sandbox, which has no projects).
 */
export function projectTurn(
  binding: ChatProject | null,
  project: Project | null,
  runnerId: string | null,
): ProjectTurn {
  if (!binding) return { kind: "bot" }

  if (!project) {
    return {
      kind: "refused",
      message: "This chat's project was deleted. Start a new chat to keep working.",
    }
  }

  if (!runnerId) {
    return {
      kind: "refused",
      message: `${project.name} is a folder on one of your runners, and this bot now runs in the cloud. Put the bot back on that runner in its settings, or start a new chat.`,
    }
  }

  if (project.runnerId !== runnerId) {
    return {
      kind: "refused",
      message: `${project.name} is on another runner than this bot. Put the bot on the project's runner in its settings, or start a new chat.`,
    }
  }

  return { kind: "project", project: { id: project.id, path: project.path } }
}
