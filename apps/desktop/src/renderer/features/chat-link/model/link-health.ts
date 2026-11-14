import type { ChatLink, CiState, LinkState, ReviewState } from "@kriyabot/protocol/chat-links"

/** How a link's tag looks: its dot colour and a short line saying why. */
export interface LinkLook {
  dot: string
  label: string
}

/** A tone for a dot, from worst to best. */
type Tone = "bad" | "warn" | "wait" | "good" | "done" | "off"

interface ToneLook {
  dot: string
}

const TONES = {
  bad: { dot: "bg-destructive" },
  warn: { dot: "bg-warning" },
  wait: { dot: "bg-info" },
  good: { dot: "bg-success" },
  done: { dot: "bg-brand" },
  off: { dot: "bg-muted-foreground/50" },
} satisfies Record<Tone, ToneLook>

const STATE_WORDS = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
  done: "Done",
} satisfies Record<LinkState, string>

const CI_WORDS = {
  pending: "CI running",
  passing: "CI passing",
  failing: "CI failing",
} satisfies Record<CiState, string>

const REVIEW_WORDS = {
  approved: "approved",
  changes_requested: "changes requested",
  commented: "reviewed",
} satisfies Record<ReviewState, string>

/** The tone of an item that is still open: CI first, then the review. */
function openTone(link: Pick<ChatLink, "ci" | "review">): Tone {
  if (link.ci === "failing") return "bad"

  if (link.review === "changes_requested") return "warn"

  if (link.ci === "pending") return "wait"

  if (link.ci === "passing" || link.review === "approved") return "good"

  return "off"
}

/** The tone of a link: closed items by how they ended, open ones by CI and review. */
function toneOf(link: Pick<ChatLink, "state" | "ci" | "review">): Tone {
  if (link.state === "merged" || link.state === "done") return "done"

  if (link.state === "closed") return "off"

  return openTone(link)
}

/** The tag's look: a dot by health, and "Open · CI failing · changes requested". */
export function linkLook(link: Pick<ChatLink, "state" | "ci" | "review">): LinkLook {
  const words = [STATE_WORDS[link.state]]
  const open = link.state === "open" || link.state === "draft"

  if (open && link.ci) words.push(CI_WORDS[link.ci])

  if (open && link.review) words.push(REVIEW_WORDS[link.review])

  return { dot: TONES[toneOf(link)].dot, label: words.join(" · ") }
}
