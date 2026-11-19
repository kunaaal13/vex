/**
 * How long a sign of life keeps orbs at their full rate: typed input, pointer travel or scroll, and
 * a page that is still changing under the reader (a running turn streams text, so its faces stay
 * smooth).
 */
export const AVATAR_AWAKE_MS = 4_000

/**
 * Idle cadence: one sampled frame a second, 58x fewer paints than the focused 60fps loop the field
 * used to run. The dot field is decoration and a still orb reads as broken, so it keeps breathing
 * while nothing happens — just slower than the eye follows a face at rest.
 */
export const AVATAR_IDLE_FRAME_MS = 1_000

/** Both material and geometry obey the same visibility and motion gate. */
export function avatarMotionActive(
  visible: boolean,
  focused: boolean,
  pageVisible: boolean,
  reduced: boolean,
): boolean {
  return visible && focused && pageVisible && !reduced
}
