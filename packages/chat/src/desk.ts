import type { DeskAction, DeskCard } from "@kriyabot/protocol/desk"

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

/**
 * The message a tapped action posts in the card's chat: what the bot offered, that the user said
 * yes, and what to do. Marked as coming from the Desk, so it reads as the user's own request.
 */
export function deskRunText(card: Pick<DeskCard, "title">, action: DeskAction): string {
  return [
    `[From your Desk] On the card "${card.title}" you offered "${action.label}", and I said yes. Do it now:`,
    action.prompt,
    ...(action.preview ? ["", "The draft I saw on the card:", action.preview] : []),
  ].join("\n")
}

/** Short ids for a card's actions, in order: `a1`, `a2`, `a3`. */
export function withActionIds(actions: readonly Omit<DeskAction, "id">[]): DeskAction[] {
  return actions.map((action, index) => ({ ...action, id: `a${index + 1}` }))
}
