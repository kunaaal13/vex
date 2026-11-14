import type { Project } from "@kriyabot/protocol/projects"

/**
 * A project's team: the bots that work in it (`Project.botIds`). Pure: the UserHub stores the
 * list, the app shows it.
 */

/** The team with `botId` in it, appended at the end; the same list when it is there already. */
export function withTeamMember(botIds: readonly number[], botId: number): number[] {
  return botIds.includes(botId) ? [...botIds] : [...botIds, botId]
}

/** The team without `botId`. */
export function withoutTeamMember(botIds: readonly number[], botId: number): number[] {
  return botIds.filter((id) => id !== botId)
}

/** Whether a bot is on a project's team. */
export function onTeam(project: Pick<Project, "botIds">, botId: number): boolean {
  return project.botIds.includes(botId)
}

/** The live projects whose team includes a bot, in the order given (where the bot works). */
export function projectsOfBot(projects: readonly Project[], botId: number): Project[] {
  return projects.filter((project) => !project.archived && onTeam(project, botId))
}
