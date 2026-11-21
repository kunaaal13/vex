import { isNull } from "@vex/core/utils/guards"
import { isDisabled } from "@vex/server/usage/monthly-turns"

/** Which project a GitHub delivery, review or CI job acts for, and on which computer if it matters. */
export interface ProjectTarget {
  userId: string
  projectId: number
  /** The computer the project must run on; null when any is fine. */
  runnerId: string | null
}

/**
 * Whether the project still exists, is not archived and, when a runner is named, still runs on it.
 * Read from the owner's hub each time: a project archived or moved since the job queued stops it.
 */
export async function projectOnRunner(env: Env, target: ProjectTarget): Promise<boolean> {
  const projects = await env.USER_HUB.getByName(target.userId).listProjects()
  const project = projects.find((candidate) => candidate.id === target.projectId)

  if (!project || project.archived) return false

  return isNull(target.runnerId) || project.runnerId === target.runnerId
}

/** `projectOnRunner`, after checking the owner's account is still turned on. */
export async function projectLive(env: Env, target: ProjectTarget): Promise<boolean> {
  const disabled = await isDisabled(env, target.userId)

  if (disabled) return false

  return projectOnRunner(env, target)
}
