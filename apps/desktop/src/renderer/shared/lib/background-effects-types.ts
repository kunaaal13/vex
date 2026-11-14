// The vocabulary the background effects worker and the page share: the effect names, the words the
// settings UI uses for them, the messages they exchange, and the cache bookkeeping both sides key
// on. Kept apart from the worker so a screen can import the labels without pulling in a Worker
// constructor, and so the two ends of the protocol cannot drift apart.

/** What the worker does to a background image. Effects that are pure CSS never reach it. */
export type BackgroundEffect = "none" | "dither" | "ascii" | "halftone" | "scanlines"

/** Every effect, in the order the settings UI lists them. */
export const BACKGROUND_EFFECTS: readonly BackgroundEffect[] = [
  "none",
  "dither",
  "ascii",
  "halftone",
  "scanlines",
]

export const BACKGROUND_EFFECT_DEFAULT: BackgroundEffect = "none"

/** Each effect's name in the settings UI. */
export const BACKGROUND_EFFECT_LABELS: Record<BackgroundEffect, string> = {
  none: "None",
  dither: "Dither",
  ascii: "ASCII",
  halftone: "Halftone",
  scanlines: "Scanlines",
}

/** The line under each effect's name in the settings UI. */
export const BACKGROUND_EFFECT_DESCRIPTIONS: Record<BackgroundEffect, string> = {
  none: "Shows the original artwork.",
  dither: "Rebuilds the artwork with a dithered color palette.",
  ascii: "Recreates the artwork with colored characters on black.",
  halftone: "Recreates the artwork with colored print dots on black.",
  scanlines: "Adds a pronounced horizontal display-line texture.",
}

/**
 * The theme an effect's output depends on. `none` and `dither` keep the artwork's own colours, so
 * both themes render the same blob; keying them apart would only double the cache. The worker and
 * the page must agree on this, or their caches split and every switch re-renders.
 */
export function effectThemeKey(effect: BackgroundEffect, light: boolean): boolean {
  return effect === "none" || effect === "dither" ? false : light
}

/** Decode and keep an image under `sourceKey`. The reply carries no blob. */
export interface LoadRequest {
  kind: "load"
  id: number
  sourceKey: string
  bytes: ArrayBuffer
}

/** Render `effect` over a loaded source. The reply carries the PNG. */
export interface RenderRequest {
  kind: "render"
  id: number
  sourceKey: string
  effect: BackgroundEffect
  light: boolean
}

export type WorkerRequest = LoadRequest | RenderRequest

/** A request before the page has given it an id. */
export type WorkerMessage = Omit<LoadRequest, "id"> | Omit<RenderRequest, "id">

/** The reply: the blob for a render, a message for a failure, neither for a load. */
export interface WorkerResponse {
  id: number
  result?: Blob
  error?: string
}

/**
 * Entries kept in each cache.
 *
 * `renderedEffects` is keyed by source, effect and theme, so one image can occupy eight entries
 * (five treatments, three of which differ by theme). A cap of three would evict the treatment the
 * user just looked at every time they flipped to another, which is the opposite of the point. This
 * holds a few images' worth of every treatment instead.
 */
const MAX_CACHED_REVISIONS = 3 * BACKGROUND_EFFECTS.length * 2

/** The `v` in a `?v=12` source key; 0 when the key carries no revision. */
export function revisionOf(key: string): number {
  const version = /[?&]v=(\d+)/.exec(key)?.[1]

  return version === undefined ? 0 : Number(version)
}

/**
 * Keeps the newest revisions of a cache, and only those. A job for a revision the user has already
 * moved past may drop its own entry here, but a newer source is never evicted on its behalf.
 */
export function pruneByRevision(map: Map<string, unknown>): void {
  const revisions = new Set<number>()

  for (const key of map.keys()) revisions.add(revisionOf(key))

  // Keys with no `?v=` all read as revision 0, so a map of them has a single revision and the
  // guard below would never fire. Fall back to insertion order in that case: the oldest entries go
  // first, which is the same intent.
  if (revisions.size <= 1) {
    const excess = map.size - MAX_CACHED_REVISIONS

    if (excess <= 0) return

    let dropped = 0

    for (const key of map.keys()) {
      if (dropped >= excess) break

      map.delete(key)
      dropped += 1
    }

    return
  }

  if (revisions.size <= MAX_CACHED_REVISIONS) return

  const keep = new Set([...revisions].toSorted((a, b) => b - a).slice(0, MAX_CACHED_REVISIONS))

  for (const key of map.keys()) {
    if (!keep.has(revisionOf(key))) map.delete(key)
  }
}
