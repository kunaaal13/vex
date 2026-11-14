/**
 * The rules for a project's folder on a runner machine. Pure: the runner applies them to the path
 * the hub sent and again to its real path (symlinks resolved), so a link cannot lead out of the
 * user's home.
 */

/** `path` without trailing slashes (the root stays `/`). */
export function withoutTrailingSlash(path: string): string {
  const trimmed = path.replace(/\/+$/, "")

  return trimmed || "/"
}

/** Whether `child` is strictly inside `parent` (both absolute, without `.` or `..` parts). */
export function isInsideFolder(child: string, parent: string): boolean {
  const base = withoutTrailingSlash(parent)
  const prefix = base === "/" ? "/" : `${base}/`

  return withoutTrailingSlash(child).startsWith(prefix) && withoutTrailingSlash(child) !== base
}

/**
 * Why `path` cannot be a project folder on a machine whose home folder is `home`, or null when it
 * can: it must be absolute, plain (no `.`, `..` or empty parts) and inside the home folder, not
 * the home folder itself.
 */
export function projectPathProblem(path: string, home: string): string | null {
  if (!path.startsWith("/")) return "A project folder must be an absolute path."

  if (path.includes("\0")) return "A project folder path cannot contain a null byte."

  const parts = withoutTrailingSlash(path).split("/").slice(1)

  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return "A project folder path cannot contain empty, . or .. parts."
  }

  if (withoutTrailingSlash(path) === withoutTrailingSlash(home)) {
    return "Pick a folder inside your home folder, not the home folder itself."
  }

  if (!isInsideFolder(path, home)) return "A project folder must be inside your home folder."

  return null
}

/** The folder's last part, as a project's default name. */
export function folderName(path: string): string {
  return withoutTrailingSlash(path).split("/").at(-1) || "Project"
}
