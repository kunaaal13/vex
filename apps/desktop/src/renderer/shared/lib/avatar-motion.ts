/** Both material and geometry obey the same visibility and motion gate. */
export function avatarMotionActive(
  visible: boolean,
  focused: boolean,
  pageVisible: boolean,
  reduced: boolean,
): boolean {
  return visible && focused && pageVisible && !reduced
}
