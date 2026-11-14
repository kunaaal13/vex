/**
 * Whether a number key may answer the card: only when nothing else has focus (the page itself) or
 * focus is inside this card, so typing elsewhere, or a stray key in another control, never answers.
 */
export function keysReachCard(card: HTMLElement | null): boolean {
  const active = document.activeElement

  return active === null || active === document.body || Boolean(card?.contains(active))
}
