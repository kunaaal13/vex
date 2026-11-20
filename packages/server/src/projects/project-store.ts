import { onTeam, withoutTeamMember } from "@vex/core/projects/project-team"
import type { Project, UpdateProjectInput } from "@vex/core/projects/schema"
import { isUndefined } from "@vex/core/utils/guards"
import { NEXT_PROJECT_ID, ProjectRow, toProject } from "@vex/server/database/user-hub"

/** The user's projects in the UserHub's SQLite (`projects`). */

const rowsOf = (cursor: SqlStorageCursor<Record<string, SqlStorageValue>>): Project[] =>
  cursor.toArray().map((row) => toProject(ProjectRow.parse(row)))

/** Every project, pinned first, then by name. */
export function listProjects(storage: DurableObjectStorage): Project[] {
  return rowsOf(
    storage.sql.exec("SELECT * FROM projects ORDER BY pinned DESC, name COLLATE NOCASE, id"),
  )
}

/** One project, or null when there is none with that id. */
export function projectById(storage: DurableObjectStorage, projectId: number): Project | null {
  return rowsOf(storage.sql.exec("SELECT * FROM projects WHERE id = ?", projectId))[0] ?? null
}

/** What a new project row needs; the folder was checked on its runner first. */
export interface NewProject {
  name: string
  runnerId: string
  path: string
  defaultBranch: string | null
  branchPrefix: string
  now: number
}

/** Adds a project. Throws when that runner's folder is a project already. */
export function insertProject(storage: DurableObjectStorage, project: NewProject): Project {
  const taken = storage.sql
    .exec(
      "SELECT id FROM projects WHERE runner_id = ? AND path = ?",
      project.runnerId,
      project.path,
    )
    .toArray()

  if (taken.length > 0) throw new Error("That folder is already a project.")

  const [row] = rowsOf(
    storage.sql.exec(
      `INSERT INTO projects (id, name, runner_id, path, default_branch, branch_prefix, bot_ids, created_at)
        VALUES (${NEXT_PROJECT_ID}, ?, ?, ?, ?, ?, '[]', ?) RETURNING *`,
      project.name,
      project.runnerId,
      project.path,
      project.defaultBranch,
      project.branchPrefix,
      project.now,
    ),
  )

  if (!row) throw new Error("The project was not saved")

  return row
}

/** Renames, pins or archives a project; returns it, or null when it is gone. */
export function updateProject(
  storage: DurableObjectStorage,
  input: UpdateProjectInput,
): Project | null {
  const { projectId, name, pinned, archived } = input

  if (!isUndefined(name)) {
    storage.sql.exec("UPDATE projects SET name = ? WHERE id = ?", name, projectId)
  }

  if (!isUndefined(pinned)) {
    storage.sql.exec("UPDATE projects SET pinned = ? WHERE id = ?", pinned ? 1 : 0, projectId)
  }

  if (!isUndefined(archived)) {
    storage.sql.exec("UPDATE projects SET archived = ? WHERE id = ?", archived ? 1 : 0, projectId)
  }

  return projectById(storage, projectId)
}

/** What a project's settings become; the prefix was checked first. */
export interface ProjectSettings {
  setupCommand: string | null
  branchPrefix: string
}

/** Saves a project's settings; returns it, or null when it is gone. */
export function saveProjectSettings(
  storage: DurableObjectStorage,
  projectId: number,
  settings: ProjectSettings,
): Project | null {
  storage.sql.exec(
    "UPDATE projects SET setup_command = ?, branch_prefix = ? WHERE id = ?",
    settings.setupCommand,
    settings.branchPrefix,
    projectId,
  )

  return projectById(storage, projectId)
}

/** Saves a project's team (`bot_ids`); returns the project, or null when it is gone. */
export function saveProjectTeam(
  storage: DurableObjectStorage,
  projectId: number,
  botIds: readonly number[],
): Project | null {
  storage.sql.exec(
    "UPDATE projects SET bot_ids = ? WHERE id = ?",
    JSON.stringify(botIds),
    projectId,
  )

  return projectById(storage, projectId)
}

/** Takes a deleted bot off every project's team. */
export function dropBotFromTeams(storage: DurableObjectStorage, botId: number): void {
  for (const project of listProjects(storage)) {
    if (!onTeam(project, botId)) continue

    saveProjectTeam(storage, project.id, withoutTeamMember(project.botIds, botId))
  }
}

/** Forgets a project. Its folder on the runner is left as it is. */
export function deleteProject(storage: DurableObjectStorage, projectId: number): void {
  storage.sql.exec("DELETE FROM projects WHERE id = ?", projectId)
}
