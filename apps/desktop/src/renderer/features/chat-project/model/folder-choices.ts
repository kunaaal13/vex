import type { DirEntry, Project } from "@kriyabot/protocol/projects"

/**
 * The home folders on a runner that can still become projects: those not already added there
 * (archived or not, since a folder is added once).
 */
export function addableFolders(
  dirs: readonly DirEntry[],
  projects: readonly Project[],
  runnerId: string,
): DirEntry[] {
  const added = new Set(
    projects.flatMap((project) => (project.runnerId === runnerId ? [project.path] : [])),
  )

  return dirs.filter((dir) => !added.has(dir.path))
}
