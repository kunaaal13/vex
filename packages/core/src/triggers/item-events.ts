/**
 * Pull request and issue events, pure: a GitHub or Linear delivery read as news about one item
 * (its routing keys, what it says about the item's health, and whether it should wake a chat that
 * follows it). Every payload is parsed with a schema; anything else is not an item event.
 */

import {
  githubBranchKey,
  githubItemKey,
  type HealthUpdate,
  linearIssueKey,
} from "@vex/core/chat/chat-links"
import { CiState, LinkState, ReviewState } from "@vex/core/protocol/chat-links"
import type { JsonValue } from "@vex/core/protocol/json"
import type { WebhookPreset } from "@vex/core/protocol/triggers"
import { z } from "zod"

import type { DeliveryEvent } from "./webhook-presets"

/**
 * Comments and reviews carrying this were written by a Vex chat (it is told to add it), so they
 * never wake a chat again.
 */
export const VEX_MARKER = "<!-- vex -->"

/**
 * The marker this app wrote before it was renamed. Still recognised: a comment a chat left on a
 * pull request months ago must not start waking that chat again just because the name moved.
 */
export const LEGACY_MARKER = "<!-- kriya -->"

/** Every marker a chat's own comment may carry. */
const MARKERS = [VEX_MARKER, LEGACY_MARKER]

/** Whether `body` carries a marker, so it was written by one of our chats. */
function isOwnComment(body: string): boolean {
  return MARKERS.some((marker) => body.includes(marker))
}

/** Who may wake a chat with a comment or review: people with write access to the repository. */
const WRITE_ACCESS = new Set(["OWNER", "MEMBER", "COLLABORATOR"])

/** CI conclusions that are a failure worth waking for. */
const FAILED = new Set(["failure", "timed_out", "startup_failure"])

/** CI conclusions that count as passing. */
const PASSED = new Set(["success", "neutral", "skipped"])

/** How much of a comment or review the chat sees. */
const DETAIL_MAX = 1500

/** Why an event wakes a chat. */
export const WakeKind = z.enum(["ci_failed", "review", "comment", "merged", "closed", "state"])

export type WakeKind = z.infer<typeof WakeKind>

/** What a waking event says, for the chat's framed message. Text from outside is cut, never trusted. */
export const ItemWake = z.object({
  kind: WakeKind,
  /** One line: "CI failed: build on 1a2b3c4". */
  headline: z.string().max(300),
  /** A comment or review body, or null. */
  detail: z
    .string()
    .max(DETAIL_MAX + 1)
    .nullable(),
  url: z.string().max(500).nullable(),
  /** The head commit, for a CI failure. */
  sha: z.string().max(64).nullable(),
})

export type ItemWake = z.infer<typeof ItemWake>

/** One event about a pull request or issue, as passed between bots (DO RPC, as JSON). */
export const ItemEvent = z.object({
  /** Routing keys (`githubItemKey`, `githubBranchKey`, `linearIssueKey`). */
  keys: z.array(z.string().max(300)).max(20),
  /** What it is about: `owner/repo#12`, `owner/repo@branch` or `ENG-12`. */
  ref: z.string().max(300),
  source: z.enum(["GitHub", "Linear"]),
  update: z.object({
    state: LinkState.optional(),
    title: z.string().max(300).optional(),
    branch: z.string().max(255).optional(),
    ci: z.object({ state: CiState, sha: z.string().max(64).nullable() }).optional(),
    review: ReviewState.optional(),
  }),
  wake: ItemWake.nullable(),
  /** Why nothing wakes, when `wake` is null. */
  quiet: z.string().max(200).nullable(),
})

export type ItemEvent = z.infer<typeof ItemEvent>

/** One item event for one linked chat (DO RPC between bots); `event` is `ItemEvent` JSON. */
export const LinkEventInput = z.object({
  threadId: z.int().positive(),
  /** The delivery's dedupe key, so the same delivery queues one wake per chat. */
  deliveryKey: z.string().min(1).max(200),
  event: z.string().max(20_000),
})

export type LinkEventInput = z.infer<typeof LinkEventInput>

/** What one linked chat did with an event: whether it still follows the item, woke, and why not. */
export const LinkEventResult = z.object({
  matched: z.boolean(),
  woke: z.boolean(),
  reason: z.string(),
})

export type LinkEventResult = z.infer<typeof LinkEventResult>

/** An `ItemEvent` from its JSON, or null when it does not parse. */
export function parseItemEvent(json: string): ItemEvent | null {
  try {
    const parsed = ItemEvent.safeParse(JSON.parse(json))

    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const Repository = z.object({ full_name: z.string().max(200) })

const Actor = z.object({ login: z.string().max(100), type: z.string().optional() })

const Head = z.object({ ref: z.string().max(255), sha: z.string().max(64) })

const PullRequest = z.object({
  number: z.int().positive(),
  html_url: z.string(),
  title: z.string(),
  state: z.string(),
  draft: z.boolean().optional(),
  merged: z.boolean().nullable().optional(),
  head: Head,
})

const PrNumbers = z.array(z.object({ number: z.int().positive() })).catch([])

const Comment = z.object({
  body: z.string().nullable().catch(null),
  html_url: z.string(),
  author_association: z.string(),
  user: Actor,
})

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

const sha7 = (sha: string) => sha.slice(0, 7)

/** Whether a comment or review should wake: someone with write access, not a bot, not our own. */
function wakingAuthor(comment: {
  author_association: string
  user: { type?: string | undefined }
}): boolean {
  return WRITE_ACCESS.has(comment.author_association) && comment.user.type !== "Bot"
}

/** Why a comment from `who` does not wake, or null when it does. */
function commentQuiet(comment: z.infer<typeof Comment>): string | null {
  if (comment.body && isOwnComment(comment.body)) return "Written from a Vex chat"

  if (!wakingAuthor(comment)) return "From someone without write access"

  return null
}

/** The state of a GitHub pull request in its payload. */
function prState(pr: z.infer<typeof PullRequest>): z.infer<typeof LinkState> {
  if (pr.merged) return "merged"

  if (pr.state === "closed") return "closed"

  return pr.draft ? "draft" : "open"
}

function prKeys(repo: string, pr: z.infer<typeof PullRequest>): string[] {
  return [githubItemKey(repo, pr.number), githubBranchKey(repo, pr.head.ref)]
}

const PullRequestEvent = z.object({
  action: z.string(),
  pull_request: PullRequest,
  repository: Repository,
  sender: Actor.optional(),
})

function pullRequestEvent(payload: JsonValue): ItemEvent | null {
  const parsed = PullRequestEvent.safeParse(payload)

  if (!parsed.success) return null

  const { action, pull_request: pr, repository, sender } = parsed.data
  const repo = repository.full_name
  const state = prState(pr)
  const update: HealthUpdate = { state, title: pr.title, branch: pr.head.ref }

  // A new head commit: CI starts over for it.
  if (["opened", "reopened", "synchronize"].includes(action)) {
    update.ci = { state: "pending", sha: pr.head.sha }
  }

  const base = { keys: prKeys(repo, pr), ref: `${repo}#${pr.number}`, update }

  if (action !== "closed") {
    return { ...base, source: "GitHub", wake: null, quiet: `Pull request ${action}` }
  }

  const by = sender ? ` by ${sender.login}` : ""

  return {
    ...base,
    source: "GitHub",
    wake: {
      kind: state === "merged" ? "merged" : "closed",
      headline: state === "merged" ? `Pull request merged${by}` : `Pull request closed${by}`,
      detail: null,
      url: pr.html_url,
      sha: null,
    },
    quiet: null,
  }
}

const ReviewEvent = z.object({
  action: z.string(),
  review: Comment.extend({ state: z.string() }),
  pull_request: PullRequest,
  repository: Repository,
})

/** A review's verdict as the link stores it; null for one that says nothing new (dismissed). */
function reviewState(state: string): z.infer<typeof ReviewState> | null {
  const parsed = ReviewState.safeParse(state.toLowerCase())

  return parsed.success ? parsed.data : null
}

const REVIEW_VERB = {
  approved: "approved the pull request",
  changes_requested: "requested changes",
  commented: "reviewed the pull request",
} satisfies Record<z.infer<typeof ReviewState>, string>

function reviewEvent(payload: JsonValue): ItemEvent | null {
  const parsed = ReviewEvent.safeParse(payload)

  if (!parsed.success) return null

  const { action, review, pull_request: pr, repository } = parsed.data
  const repo = repository.full_name
  const verdict = reviewState(review.state)
  const update: HealthUpdate = { title: pr.title, branch: pr.head.ref }

  if (verdict) update.review = verdict

  const base = { keys: prKeys(repo, pr), ref: `${repo}#${pr.number}`, update }
  const quiet = action === "submitted" && verdict ? commentQuiet(review) : `Review ${action}`

  if (quiet || !verdict) return { ...base, source: "GitHub", wake: null, quiet: quiet ?? null }

  return {
    ...base,
    source: "GitHub",
    wake: {
      kind: "review",
      headline: `${review.user.login} ${REVIEW_VERB[verdict]}`,
      detail: review.body ? cut(review.body, DETAIL_MAX) : null,
      url: review.html_url,
      sha: null,
    },
    quiet: null,
  }
}

const ReviewCommentEvent = z.object({
  action: z.string(),
  comment: Comment.extend({ path: z.string().max(500).optional() }),
  pull_request: PullRequest,
  repository: Repository,
})

function reviewCommentEvent(payload: JsonValue): ItemEvent | null {
  const parsed = ReviewCommentEvent.safeParse(payload)

  if (!parsed.success) return null

  const { action, comment, pull_request: pr, repository } = parsed.data
  const repo = repository.full_name
  const base = {
    keys: prKeys(repo, pr),
    ref: `${repo}#${pr.number}`,
    update: { title: pr.title, branch: pr.head.ref },
  }
  const quiet = action === "created" ? commentQuiet(comment) : `Comment ${action}`

  if (quiet) return { ...base, source: "GitHub", wake: null, quiet }

  const where = comment.path ? ` on ${comment.path}` : ""

  return {
    ...base,
    source: "GitHub",
    wake: {
      kind: "comment",
      headline: `${comment.user.login} commented${where}`,
      detail: comment.body ? cut(comment.body, DETAIL_MAX) : null,
      url: comment.html_url,
      sha: null,
    },
    quiet: null,
  }
}

const Issue = z.object({
  number: z.int().positive(),
  title: z.string(),
  state: z.string(),
  html_url: z.string(),
})

const IssueCommentEvent = z.object({
  action: z.string(),
  issue: Issue,
  comment: Comment,
  repository: Repository,
})

function issueCommentEvent(payload: JsonValue): ItemEvent | null {
  const parsed = IssueCommentEvent.safeParse(payload)

  if (!parsed.success) return null

  const { action, issue, comment, repository } = parsed.data
  const repo = repository.full_name
  const base = {
    keys: [githubItemKey(repo, issue.number)],
    ref: `${repo}#${issue.number}`,
    update: { title: issue.title },
  }
  const quiet = action === "created" ? commentQuiet(comment) : `Comment ${action}`

  if (quiet) return { ...base, source: "GitHub", wake: null, quiet }

  return {
    ...base,
    source: "GitHub",
    wake: {
      kind: "comment",
      headline: `${comment.user.login} commented`,
      detail: comment.body ? cut(comment.body, DETAIL_MAX) : null,
      url: comment.html_url,
      sha: null,
    },
    quiet: null,
  }
}

const IssuesEvent = z.object({
  action: z.string(),
  issue: Issue,
  repository: Repository,
  sender: Actor.optional(),
})

function issuesEvent(payload: JsonValue): ItemEvent | null {
  const parsed = IssuesEvent.safeParse(payload)

  if (!parsed.success) return null

  const { action, issue, repository, sender } = parsed.data
  const repo = repository.full_name
  const state = issue.state === "closed" ? "closed" : "open"
  const base = {
    keys: [githubItemKey(repo, issue.number)],
    ref: `${repo}#${issue.number}`,
    update: { state, title: issue.title } satisfies HealthUpdate,
  }

  if (action !== "closed")
    return { ...base, source: "GitHub", wake: null, quiet: `Issue ${action}` }

  return {
    ...base,
    source: "GitHub",
    wake: {
      kind: "closed",
      headline: `Issue closed${sender ? ` by ${sender.login}` : ""}`,
      detail: null,
      url: issue.html_url,
      sha: null,
    },
    quiet: null,
  }
}

/** A CI run, whichever GitHub event carried it. */
interface CiRun {
  repo: string
  action: string
  name: string
  branch: string | null
  sha: string
  conclusion: string | null
  prs: readonly number[]
  url: string | null
}

/** What a CI run says: pending while it runs, passing or failing once completed. */
function ciEvent(run: CiRun): ItemEvent | null {
  const keys = run.prs.map((number) => githubItemKey(run.repo, number))

  if (run.branch) keys.push(githubBranchKey(run.repo, run.branch))

  if (keys.length === 0) return null

  const [first] = run.prs
  const ref = first ? `${run.repo}#${first}` : `${run.repo}@${run.branch ?? ""}`
  const base = { keys, ref }

  if (run.action !== "completed") {
    return {
      ...base,
      source: "GitHub",
      update: { ci: { state: "pending", sha: run.sha } },
      wake: null,
      quiet: `${run.name} is running`,
    }
  }

  const conclusion = run.conclusion ?? ""

  if (PASSED.has(conclusion)) {
    return {
      ...base,
      source: "GitHub",
      update: { ci: { state: "passing", sha: run.sha } },
      wake: null,
      quiet: `${run.name} passed`,
    }
  }

  if (!FAILED.has(conclusion)) {
    return { ...base, source: "GitHub", update: {}, wake: null, quiet: `${run.name} ${conclusion}` }
  }

  return {
    ...base,
    source: "GitHub",
    update: { ci: { state: "failing", sha: run.sha } },
    wake: {
      kind: "ci_failed",
      headline: `CI failed: ${cut(run.name, 120)} on ${sha7(run.sha)}`,
      detail: null,
      url: run.url,
      sha: run.sha,
    },
    quiet: null,
  }
}

const CheckSuiteEvent = z.object({
  action: z.string(),
  check_suite: z.object({
    head_branch: z.string().nullable(),
    head_sha: z.string().max(64),
    conclusion: z.string().nullable(),
    pull_requests: PrNumbers,
    app: z.object({ name: z.string() }).nullable().optional(),
  }),
  repository: Repository,
})

const CheckRunEvent = z.object({
  action: z.string(),
  check_run: z.object({
    name: z.string(),
    head_sha: z.string().max(64),
    conclusion: z.string().nullable(),
    html_url: z.string().nullable().optional(),
    pull_requests: PrNumbers,
    check_suite: z.object({ head_branch: z.string().nullable() }).optional(),
  }),
  repository: Repository,
})

const WorkflowRunEvent = z.object({
  action: z.string(),
  workflow_run: z.object({
    name: z.string().nullable(),
    head_branch: z.string().nullable(),
    head_sha: z.string().max(64),
    conclusion: z.string().nullable(),
    html_url: z.string(),
    pull_requests: PrNumbers,
  }),
  repository: Repository,
})

function checkSuiteEvent(payload: JsonValue): ItemEvent | null {
  const parsed = CheckSuiteEvent.safeParse(payload)

  if (!parsed.success) return null

  const { action, check_suite: suite, repository } = parsed.data

  return ciEvent({
    repo: repository.full_name,
    action,
    name: suite.app?.name ?? "Checks",
    branch: suite.head_branch,
    sha: suite.head_sha,
    conclusion: suite.conclusion,
    prs: suite.pull_requests.map((pr) => pr.number),
    url: null,
  })
}

function checkRunEvent(payload: JsonValue): ItemEvent | null {
  const parsed = CheckRunEvent.safeParse(payload)

  if (!parsed.success) return null

  const { action, check_run: run, repository } = parsed.data

  return ciEvent({
    repo: repository.full_name,
    action,
    name: run.name,
    branch: run.check_suite?.head_branch ?? null,
    sha: run.head_sha,
    conclusion: run.conclusion,
    prs: run.pull_requests.map((pr) => pr.number),
    url: run.html_url ?? null,
  })
}

function workflowRunEvent(payload: JsonValue): ItemEvent | null {
  const parsed = WorkflowRunEvent.safeParse(payload)

  if (!parsed.success) return null

  const { action, workflow_run: run, repository } = parsed.data

  return ciEvent({
    repo: repository.full_name,
    action,
    name: run.name ?? "Workflow",
    branch: run.head_branch,
    sha: run.head_sha,
    conclusion: run.conclusion,
    prs: run.pull_requests.map((pr) => pr.number),
    url: run.html_url,
  })
}

const GITHUB_EVENTS = {
  pull_request: pullRequestEvent,
  pull_request_review: reviewEvent,
  pull_request_review_comment: reviewCommentEvent,
  issue_comment: issueCommentEvent,
  issues: issuesEvent,
  check_suite: checkSuiteEvent,
  check_run: checkRunEvent,
  workflow_run: workflowRunEvent,
} satisfies Record<string, (payload: JsonValue) => ItemEvent | null>

function isGithubEvent(type: string): type is keyof typeof GITHUB_EVENTS {
  return Object.hasOwn(GITHUB_EVENTS, type)
}

const LinearState = z.object({ type: z.string(), name: z.string().max(100) })

const LinearIssueEvent = z.object({
  action: z.string(),
  type: z.literal("Issue"),
  url: z.string().optional(),
  data: z.object({
    identifier: z.string().max(30),
    title: z.string(),
    url: z.string().optional(),
    state: LinearState.optional(),
  }),
  updatedFrom: z.object({ stateId: z.string().optional() }).optional(),
})

const LinearCommentEvent = z.object({
  action: z.string(),
  type: z.literal("Comment"),
  url: z.string().optional(),
  data: z.object({
    body: z.string().catch(""),
    issue: z.object({ identifier: z.string().max(30), title: z.string().optional() }),
    user: z.object({ name: z.string().max(100) }).optional(),
  }),
})

/** A Linear workflow state type as the link stores it. */
function linearState(type: string): z.infer<typeof LinkState> {
  if (type === "completed") return "done"

  return type === "canceled" ? "closed" : "open"
}

function linearEvent(payload: JsonValue): ItemEvent | null {
  const issue = LinearIssueEvent.safeParse(payload)

  if (issue.success) {
    const { action, data, updatedFrom, url } = issue.data
    const update: HealthUpdate = { title: data.title }

    if (data.state) update.state = linearState(data.state.type)

    const base = { keys: [linearIssueKey(data.identifier)], ref: data.identifier, update }

    if (action !== "update" || !updatedFrom?.stateId || !data.state) {
      return { ...base, source: "Linear", wake: null, quiet: `Issue ${action}` }
    }

    return {
      ...base,
      source: "Linear",
      wake: {
        kind: "state",
        headline: `Moved to ${data.state.name}`,
        detail: null,
        url: data.url ?? url ?? null,
        sha: null,
      },
      quiet: null,
    }
  }

  const comment = LinearCommentEvent.safeParse(payload)

  if (!comment.success) return null

  const { action, data, url } = comment.data
  const base = {
    keys: [linearIssueKey(data.issue.identifier)],
    ref: data.issue.identifier,
    update: {},
  }

  if (action !== "create")
    return { ...base, source: "Linear", wake: null, quiet: `Comment ${action}` }

  if (isOwnComment(data.body)) {
    return { ...base, source: "Linear", wake: null, quiet: "Written from a Vex chat" }
  }

  return {
    ...base,
    source: "Linear",
    wake: {
      kind: "comment",
      headline: `${data.user?.name ?? "Someone"} commented`,
      detail: data.body ? cut(data.body, DETAIL_MAX) : null,
      url: url ?? null,
      sha: null,
    },
    quiet: null,
  }
}

/**
 * The delivery as news about a pull request or issue, or null when it is not one (a push, a
 * Stripe event, an event type Vex does not read).
 */
export function itemEvent(
  preset: WebhookPreset,
  event: DeliveryEvent | null,
  payload: JsonValue,
): ItemEvent | null {
  if (preset === "linear") return linearEvent(payload)

  if (preset !== "github" || !event || !isGithubEvent(event.type)) return null

  return GITHUB_EVENTS[event.type](payload)
}
