import { useState } from "react"

/**
 * Whether a card arrived after the list first loaded, so only a card that lands while the inbox is
 * open plays its entrance; the cards already there on a visit appear still. `ready` marks the first
 * successful read, whose ids seed what counts as already there.
 */
export function useArrivals(ids: readonly string[], ready: boolean): (id: string) => boolean {
  const [seed, setSeed] = useState<ReadonlySet<string> | null>(null)

  // Seeding during render (not in an effect) keeps the first loaded cards from ever animating.
  if (ready && seed === null) setSeed(new Set(ids))

  return (id) => seed !== null && !seed.has(id)
}
