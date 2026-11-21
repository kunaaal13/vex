import { existsSync, statSync } from "node:fs"
import { isAbsolute, join, normalize, relative } from "node:path"

/**
 * A file of the built page for a request's `pathname`, or null when the path would leave
 * `pageDir`, cannot be decoded, or names no file.
 */
export function pageFile(pageDir: string, pathname: string): string | null {
  let decoded: string

  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }

  const file = normalize(join(pageDir, decoded))
  const inside = relative(pageDir, file)

  if (inside.startsWith("..") || isAbsolute(inside)) return null

  return existsSync(file) && statSync(file).isFile() ? file : null
}
