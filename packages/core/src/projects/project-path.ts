/**
 * The rules for a project's folder on a runner machine. Pure: the runner applies them to the path
 * the hub sent and again to its real path (symlinks resolved), so a link cannot lead out of the
 * user's home.
 */

function isWindowsPath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || /^(?:\\\\|\/\/)/.test(path)
}

function windowsPath(path: string): string {
  return path.replaceAll("\\", "/")
}

/** `path` without trailing separators (the root stays a root). */
export function withoutTrailingSlash(path: string): string {
  if (/^[a-z]:[\\/]+$/i.test(path)) return path.slice(0, 3)

  const trimmed = isWindowsPath(path) ? path.replace(/[\\/]+$/, "") : path.replace(/\/+$/, "")

  return trimmed || "/"
}

/** Whether `child` is strictly inside `parent` (both absolute, without `.` or `..` parts). */
export function isInsideFolder(child: string, parent: string): boolean {
  const windows = isWindowsPath(parent)
  const base = windows
    ? windowsPath(withoutTrailingSlash(parent)).toLowerCase()
    : withoutTrailingSlash(parent)
  const candidate = windows
    ? windowsPath(withoutTrailingSlash(child)).toLowerCase()
    : withoutTrailingSlash(child)
  const prefix = base.endsWith("/") ? base : `${base}/`

  return candidate.startsWith(prefix) && candidate !== base
}

/**
 * Why `path` cannot be a project folder on a machine whose home folder is `home`, or null when it
 * can: it must be absolute, plain (no `.`, `..` or empty parts) and inside the home folder, not
 * the home folder itself.
 */
export function projectPathProblem(path: string, home: string): string | null {
  const windows = isWindowsPath(home)
  const normalized = windows ? windowsPath(path) : path
  const normalizedHome = windows ? windowsPath(home) : home
  const absolute = windows
    ? /^(?:[a-z]:\/|\/\/[^/]+\/[^/]+(?:\/|$))/i.test(normalized)
    : normalized.startsWith("/")

  if (!absolute) return "A project folder must be an absolute path."

  if (path.includes("\0")) return "A project folder path cannot contain a null byte."

  const start = windows && normalized.startsWith("//") ? 2 : 1
  const parts = withoutTrailingSlash(normalized).split("/").slice(start)

  if (
    parts.some(
      (part) => part === "" || part === "." || part === ".." || (windows && /[<>:"|?*]/.test(part)),
    )
  ) {
    return "A project folder path cannot contain empty, . or .. parts."
  }

  const target = withoutTrailingSlash(normalized)
  const base = withoutTrailingSlash(normalizedHome)

  if (windows ? target.toLowerCase() === base.toLowerCase() : target === base) {
    return "Pick a folder inside your home folder, not the home folder itself."
  }

  if (!isInsideFolder(path, home)) return "A project folder must be inside your home folder."

  return null
}

/** The folder's last part, as a project's default name. */
export function folderName(path: string): string {
  const name = withoutTrailingSlash(path)

  return (isWindowsPath(path) ? windowsPath(name) : name).split("/").at(-1) || "Project"
}
