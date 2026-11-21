import type { Project, UpdateProjectInput } from "@vex/core/projects/schema"

import type { UserHubProjects } from "./projects"

/** What archiving or restoring a project needs: the project store and its CI credentials. */
interface ProjectArchiveHost {
  userId: string
  projects: Pick<UserHubProjects, "projectFor" | "updateProject">
  /** Revokes every CI job credential the project's repository was given. */
  revokeCiCredentials(userId: string, projectId: number): Promise<void>
}

/**
 * Updates a project, revoking its CI job credentials around an archive: before a restore (so no
 * credential from before the archive works again) and after an archive.
 */
export async function updateProjectWithCredentials(
  host: ProjectArchiveHost,
  input: UpdateProjectInput,
): Promise<Project> {
  const current = input.archived === false ? host.projects.projectFor(input.projectId) : null

  if (input.archived === false && current?.archived)
    await host.revokeCiCredentials(host.userId, input.projectId)

  const project = host.projects.updateProject(input)

  if (input.archived) await host.revokeCiCredentials(host.userId, project.id)

  return project
}
