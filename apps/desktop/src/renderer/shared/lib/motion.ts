/** The media query for a reader who asked the system for less motion. */
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"

/** Whether the reader asked for less motion; false where `matchMedia` is missing (tests, SSR). */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !("matchMedia" in window)) return false

  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

/**
 * The `behavior` for a scroll started from code. An explicit `"smooth"` overrides the stylesheet's
 * reduced-motion `scroll-behavior`, so every JS scroll asks here: a jump under reduced motion.
 */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth"
}
