import type { DeskAction, DeskCard, DeskDecision, PostDeskCardInput } from "@vex/core/desk/schema"

import { clip, oneLine, plainText } from "../utils/text"

/** Cards one bot may post in `DESK_CAP_WINDOW_MS`; past it, `desk_post` asks it to keep the best. */
export const DESK_DAILY_CAP = 10

export const DESK_CAP_WINDOW_MS = 24 * 60 * 60 * 1000

/** Closed cards the Desk keeps showing (newest first), so an action's result is easy to find. */
export const RECENT_CLOSED_CARDS = 20

/** A card's id, from the tool call that posted it: a resent call finds the same card. */
export function deskCardId(botId: number, turnId: number, callId: string): string {
  return `desk:${botId}:${turnId}:${callId}`
}

/** Whether a card is showing now: open, or snoozed until a time that has passed. */
export function isShowing(card: Pick<DeskCard, "status" | "snoozeUntil">, now: number): boolean {
  if (card.status === "open") return true

  return card.status === "snoozed" && card.snoozeUntil !== null && card.snoozeUntil <= now
}

/** Whether a card waits on the user: it shows now and offers something to do. */
export function cardNeedsUser(card: DeskCard, now: number): boolean {
  return isShowing(card, now) && card.actions.length > 0
}

/** Prefix for choice follow-ups, which cannot consume an action's pending allowance. */
export const DESK_DECISION_CLIENT_PREFIX = "desk-decision-"

/** The follow-up a tap posts as the user in the card's chat. */
export function deskRunText(card: Pick<DeskCard, "title">, action: DeskAction): string {
  if (action.decision) {
    return [
      `[From your Desk] On the card "${card.title}" I chose "${action.label}".`,
      `What this choice means: ${action.prompt}`,
      "Follow up on this choice. Use the normal permission checks for any action.",
    ].join("\n")
  }

  return [
    `[From your Desk] On the card "${card.title}" you offered "${action.label}", and I said yes. Do it now:`,
    action.prompt,
    ...(action.preview ? ["", "The draft I saw on the card:", action.preview] : []),
  ].join("\n")
}

/**
 * A decision's options become ordinary actions, so storage, ids and taps stay as they are. Every
 * choice carries the decision marker; only the recommended one carries the bot's reason.
 */
export function decisionActions(decision: DeskDecision): Omit<DeskAction, "id">[] {
  return decision.options.map((option, index) => {
    const action: Omit<DeskAction, "id"> = {
      label: option.label,
      prompt: option.impact,
      decision: {},
    }

    if (index + 1 === decision.recommended)
      action.decision = { recommendation: decision.whyRecommended }

    return action
  })
}

/** Short ids for a card's actions, in order: `a1`, `a2`, `a3`. */
export function withActionIds(actions: readonly Omit<DeskAction, "id">[]): DeskAction[] {
  return actions.map((action, index) => ({ ...action, id: `a${index + 1}` }))
}

/** The call id of a background turn's fallback card: one per turn, so a repeat adds nothing. */
export const FALLBACK_CARD_CALL = "auto-reply"

/** The call id of a failed routine run's card, one per run's turn. */
export const ROUTINE_FAILED_CALL = "routine-failed"

/** How a background turn ended, as far as the Desk goes. */
export interface BackgroundEnd {
  /** The turn finished, was not stopped, and did not report itself failed. */
  ok: boolean
  /** Nothing worth telling by design: a quiet check-in, or a reply someone else reports. */
  silent: boolean
  /** Its final message; empty when it said nothing. */
  reply: string
  /** The bot called `desk_post` in this turn. */
  posted: boolean
  /** Tasks it handed other bots are still out: the turn their answers start decides. */
  waiting: boolean
  /** It answered in a chat the user was in (a relay into their chat): no card needed. */
  interactive: boolean
}

/**
 * Whether a background turn's reply becomes an fyi card: it said something, ran fine, and the bot
 * put nothing on the Desk itself.
 */
export function fallbackCardNeeded(end: BackgroundEnd): boolean {
  if (!end.ok || end.silent || end.waiting || end.interactive) return false

  if (end.posted) return false

  return end.reply.trim() !== ""
}

/** An fyi card (no actions) from a background reply: its source as the title, its words as found. */
export function fallbackCard(source: string, reply: string): PostDeskCardInput {
  return {
    title: clip(oneLine(source), 120) || "Background run",
    why: "Finished on its own. Open the chat for the whole reply.",
    found: clip(plainText(reply), 600) || "Finished.",
    sources: [],
    actions: [],
  }
}

/** A needs-you card for a failed routine run: what went wrong, and running it again. */
export function routineFailureCard(
  routine: { name: string; prompt: string },
  error: string,
): PostDeskCardInput {
  const name = clip(oneLine(routine.name), 80)

  return {
    title: clip(`${name} failed`, 120),
    why: "A routine run failed. Open its chat to see what happened, or run it again.",
    found: clip(plainText(error), 600) || "The run ended in an error.",
    sources: [],
    actions: [
      {
        label: "Run it again",
        prompt: clip(`Run the routine "${name}" again now. Its task:\n${routine.prompt}`, 2000),
      },
    ],
  }
}
