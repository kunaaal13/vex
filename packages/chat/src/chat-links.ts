/**
 * Chat links, pure: reading a pull request or issue address, the routing keys events are matched
 * by, and how a link's health moves when an event or the runner reports.
 */

import type { ChatLinkKind, CiState, LinkState, ReviewState } from "@kriyabot/protocol/chat-links"

/** Fix tries in a row (since CI last passed) before Auto-fix CI stops asking. */
export const MAX_FIX_ATTEMPTS = 3

/** Wakes per linked chat in an hour; more events only update the tag. */
export const WAKES_PER_HOUR = 4

/** What a pull request or issue address names. */
export interface ParsedLink {
  kind: ChatLinkKind
  ref: string
  url: string
}

/** A GitHub repository's `owner/name`, as GitHub allows them. */
const REPO = "([A-Za-z0-9-]{1,39})/([A-Za-z0-9._-]{1,100})"

const GITHUB = new RegExp(`^https://github\\.com/${REPO}/(pull|issues)/(\\d{1,9})(?:[/?#].*)?$`)

const LINEAR =
  /^https:\/\/linear\.app\/[\w-]{1,80}\/issue\/([A-Za-z][A-Za-z0-9]{0,9}-\d{1,9})(?:[/?#].*)?$/

/** The pull request or issue at `address`, or null when it is not a GitHub or Linear one. */
export function parseLinkUrl(address: string): ParsedLink | null {
  const text = address.trim()
  const github = GITHUB.exec(text)

  if (github) {
    const [, owner = "", name = "", type = "", number = ""] = github
    const kind = type === "pull" ? "github_pr" : "github_issue"
    const ref = `${owner}/${name}#${Number(number)}`

    return { kind, ref, url: `https://github.com/${owner}/${name}/${type}/${Number(number)}` }
  }

  const linear = LINEAR.exec(text)

  if (linear) {
    const ref = (linear[1] ?? "").toUpperCase()

    return { kind: "linear_issue", ref, url: text.split(/[?#]/)[0] ?? text }
  }

  return null
}

/** The routing key for a GitHub pull request or issue: `github:owner/repo#12`, case-folded. */
export function githubItemKey(repo: string, number: number): string {
  return `github:${repo.toLowerCase()}#${number}`
}

/** The routing key for a GitHub branch: `github:owner/repo@branch` (the branch keeps its case). */
export function githubBranchKey(repo: string, branch: string): string {
  return `github:${repo.toLowerCase()}@${branch}`
}

/** The routing key for a Linear issue: `linear:ENG-123`. */
export function linearIssueKey(identifier: string): string {
  return `linear:${identifier.toUpperCase()}`
}

/**
 * Every key an event about this link may carry: its own number, and for a pull request its head
 * branch too (a CI run of a fork's branch names no pull request).
 */
export function linkKeys(link: {
  kind: ChatLinkKind
  ref: string
  branch: string | null
}): string[] {
  if (link.kind === "linear_issue") return [linearIssueKey(link.ref)]

  const [repo = "", number = ""] = link.ref.split("#")
  const keys = [githubItemKey(repo, Number(number))]

  if (link.kind === "github_pr" && link.branch) keys.push(githubBranchKey(repo, link.branch))

  return keys
}

/** A link's health, as stored. */
export interface LinkHealth {
  state: LinkState
  title: string | null
  branch: string | null
  ci: CiState | null
  ciSha: string | null
  review: ReviewState | null
  fixAttempts: number
}

/** What an event or the runner says about a linked item; what it leaves out stays. */
export interface HealthUpdate {
  state?: LinkState | undefined
  title?: string | undefined
  branch?: string | undefined
  ci?: { state: CiState; sha: string | null } | undefined
  review?: ReviewState | undefined
}

/**
 * The health after an update. A CI result for the same head commit never turns a failure back to
 * passing or pending (another check of that commit failed); a new commit starts over. Passing CI
 * resets the fix count.
 */
export function nextHealth(current: LinkHealth, update: HealthUpdate): LinkHealth {
  const next: LinkHealth = { ...current }

  if (update.state) next.state = update.state

  if (update.title) next.title = update.title

  if (update.branch) next.branch = update.branch

  if (update.review) next.review = update.review

  const ci = update.ci

  if (!ci) return next

  const sameCommit = ci.sha !== null && ci.sha === current.ciSha

  if (sameCommit && current.ci === "failing" && ci.state !== "failing") return next

  next.ci = ci.state
  next.ciSha = ci.sha ?? current.ciSha

  if (ci.state === "passing") next.fixAttempts = 0

  return next
}
