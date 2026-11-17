import { withoutTrailingSlash } from "./project-path"

/**
 * Names for a chat's own git worktree: a slug from the bot and chat, the branch it works on, and
 * its folder inside the project's ignored `.vex/`. Pure, so the BotAgent names it once when the
 * chat binds and the runner checks what it is sent.
 */

/** The branch prefix a project starts with when the user's name gives none. */
export const DEFAULT_BRANCH_PREFIX = "vex/"

/** Where a project's chat worktrees live, relative to the project folder. */
export const WORKTREES_DIR = ".vex/worktrees"

/**
 * Where worktrees lived before the rename. A chat created then has its folder here, and the
 * absolute path is stored in its binding, so the old location is still recognised.
 */
export const LEGACY_WORKTREES_DIR = ".kriya/worktrees"

/** A worktree slug: lowercase letters, digits and dashes, starting with a letter or digit. */
export const WORKTREE_SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/

/** `text` as lowercase words joined by dashes, at most `max` characters; empty when none are left. */
function slugify(text: string, max: number): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "")
}

/** A chat's worktree slug: the bot's name, then its id and the chat's, so it is unique. */
export function chatSlug(botName: string, botId: number, threadId: number): string {
  const name = slugify(botName, 40)

  return name ? `${name}-${botId}-${threadId}` : `bot-${botId}-${threadId}`
}

/**
 * Why `prefix` cannot start a branch name, or null when it can: letters, digits, `.`, `_`, `-` and
 * `/`, no `..`, `//`, `@{` or leading `/`, `-` or `.`, at most 40 characters. Empty is allowed.
 */
export function branchPrefixProblem(prefix: string): string | null {
  if (prefix.length > 40) return "Keep the branch prefix to 40 characters."

  if (!/^[\w./-]*$/.test(prefix)) {
    return "A branch prefix may use letters, digits, dots, dashes, underscores and slashes."
  }

  if (/^[-./]|\.\.|\/\/|\.lock\/|\/\./.test(prefix)) {
    return "A branch prefix cannot start with -, . or /, or contain .., // or a part starting with a dot."
  }

  return null
}

/** A new project's branch prefix: the user's first name as a slug (`ada/`), else the default. */
export function branchPrefixFor(userName: string | null): string {
  const first = slugify(userName?.trim().split(/\s+/)[0] ?? "", 30)

  return first ? `${first}/` : DEFAULT_BRANCH_PREFIX
}

/** The branch a chat's worktree works on: the project's prefix, then the chat's slug. */
export function worktreeBranch(prefix: string, slug: string): string {
  return `${prefix}${slug}`
}

/** The chat's worktree folder (absolute, on the runner), inside the project's `.vex/`. */
export function worktreePath(projectPath: string, slug: string): string {
  return `${withoutTrailingSlash(projectPath)}/${WORKTREES_DIR}/${slug}`
}

/**
 * The slug of a worktree folder made by {@link worktreePath}, or null for any other path. A
 * folder made before the rename, under `.kriya/worktrees`, still answers: the chat's binding
 * holds that absolute path and must keep resolving.
 */
export function worktreeSlugOf(projectPath: string, path: string): string | null {
  const root = withoutTrailingSlash(projectPath)

  for (const dir of [WORKTREES_DIR, LEGACY_WORKTREES_DIR]) {
    const prefix = `${root}/${dir}/`

    if (!path.startsWith(prefix)) continue

    const slug = path.slice(prefix.length)

    return WORKTREE_SLUG.test(slug) ? slug : null
  }

  return null
}
