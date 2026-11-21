import { isTyping } from "@/shared/lib/hotkeys"

/**
 * Whether a number key may answer the card: only while focus is inside this card and not in its
 * own text field, so a stray digit typed anywhere else never sends an answer.
 */
export function keysReachCard(card: HTMLElement | null): boolean {
  const active = document.activeElement

  if (!card || !active || !card.contains(active)) return false

  return !isTyping(active)
}
