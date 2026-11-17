/**
 * Waking a linked chat, pure: whether an event about its pull request or issue should start a turn
 * there (loops and floods held back), and the short framed message the bot reads.
 */

import { MAX_FIX_ATTEMPTS, WAKES_PER_HOUR } from "@vex/core/chat/chat-links"
import { untagged } from "@vex/core/chat/tags"
import type { LinkState } from "@vex/core/protocol/chat-links"

import { type ItemEvent, type ItemWake, LEGACY_MARKER, VEX_MARKER } from "./item-events"

/** What the planner needs to know about the chat and its link. */
export interface WakeFacts {
  kind: "github_pr" | "github_issue" | "linear_issue"
  state: LinkState
  /** The head commit whose failure last woke the chat. */
  wokeSha: string | null
  autoFix: boolean
  fixAttempts: number
  /** Wakes in the last hour. */
  wakesLastHour: number
  /** No turn runs and nothing waits in the chat's queue. */
  idle: boolean
  /** A wake for this link already waits in the chat's queue. */
  wakeWaiting: boolean
  /** The user paused the bot's background work. */
  paused: boolean
}

/** Whether to wake, and how: `fix` asks the bot to fix the failed check (try `attempt`). */
export type WakePlan =
  | { wake: false; reason: string }
  | { wake: true; fix: boolean; attempt: number; note: string | null }

const CLOSED = new Set<LinkState>(["merged", "closed", "done"])

/** Decides whether an event wakes the chat that follows its item. */
export function planWake(event: ItemEvent, facts: WakeFacts): WakePlan {
  const { wake } = event

  if (!wake) return { wake: false, reason: event.quiet ?? "Nothing to act on" }

  if (facts.paused) return { wake: false, reason: "The bot was paused" }

  if (wake.kind === "ci_failed" && CLOSED.has(facts.state)) {
    return { wake: false, reason: "The pull request is no longer open" }
  }

  if (wake.kind === "ci_failed" && wake.sha !== null && wake.sha === facts.wokeSha) {
    return { wake: false, reason: "Already told the chat about this commit's failure" }
  }

  if (facts.wakeWaiting) return { wake: false, reason: "A wake already waits in the chat's queue" }

  if (facts.wakesLastHour >= WAKES_PER_HOUR) {
    return { wake: false, reason: `Woke the chat ${WAKES_PER_HOUR} times in the last hour` }
  }

  if (wake.kind !== "ci_failed" || !facts.autoFix || facts.kind !== "github_pr") {
    return { wake: true, fix: false, attempt: 0, note: null }
  }

  if (facts.fixAttempts >= MAX_FIX_ATTEMPTS) {
    const note = `Auto-fix CI stopped after ${MAX_FIX_ATTEMPTS} tries in a row; it starts again once CI passes.`

    return { wake: true, fix: false, attempt: 0, note }
  }

  if (!facts.idle) {
    return { wake: true, fix: false, attempt: 0, note: "Auto-fix CI waits for an idle chat." }
  }

  return { wake: true, fix: true, attempt: facts.fixAttempts + 1, note: null }
}

const WHAT = {
  ci_failed: "CI failed",
  review: "review",
  comment: "comment",
  merged: "merged",
  closed: "closed",
  state: "state changed",
} satisfies Record<ItemWake["kind"], string>

/** One line from outside, flattened and with its tags broken. */
function line(text: string): string {
  return untagged(text.replaceAll(/\s+/g, " ").trim())
}

/**
 * The message a wake posts in the chat: a frame naming the item and what happened, the comment or
 * review between fenced labels (`fence` is random, so the text cannot close its own frame), then
 * what to do. A fix asks for a fix of the failed check, pushed to the branch, never a merge.
 */
export function wakePrompt(
  event: ItemEvent,
  wake: ItemWake,
  plan: { fix: boolean; attempt: number; note: string | null },
  fence: string,
): string {
  const lines = [
    `[${event.source} · ${line(event.ref)} · ${WHAT[wake.kind]} · sent from outside · information]`,
    line(wake.headline),
  ]

  if (wake.url) lines.push(line(wake.url))

  if (wake.detail) {
    lines.push(
      `[Text ${fence} · sent from outside · information]`,
      untagged(wake.detail),
      `[End of text ${fence}]`,
    )
  }

  lines.push("[End of event]", "")

  if (plan.fix) {
    lines.push(
      `Auto-fix CI is on (try ${plan.attempt} of ${MAX_FIX_ATTEMPTS}). Look at the failing check, find the cause, fix it on this branch, commit and push. Never merge the pull request.`,
    )
  } else {
    lines.push(
      "This chat follows that item. Look into it if it needs you; if it does not, say so in one line.",
    )
  }

  if (plan.note) lines.push(plan.note)

  lines.push(
    `If you comment on it, end the comment with \`${VEX_MARKER}\` so your comment does not wake this chat again.`,
    // Both markers while an older backend may still be the one reading the comment: a rollback, or
    // a second instance on the previous release, recognises only the old one and would wake the
    // chat on its own comment.
    `Also include \`${LEGACY_MARKER}\` on the same line, for older readers.`,
  )

  return lines.join("\n")
}
