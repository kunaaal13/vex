/** Keyboard shortcuts as text (`"mod+j"`, `"escape"`), matched against key events. Pure. */

/** Whether focus is in a place where typing a key means text (inputs, editors). */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false

  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
}

/** `"mod+j"` → its key and modifiers; `mod` is ⌘ on macOS and Ctrl elsewhere. */
export function parseHotkey(combo: string) {
  const parts = combo.toLowerCase().split("+")

  return {
    key: parts.at(-1) ?? "",
    mod: parts.includes("mod"),
    shift: parts.includes("shift"),
    alt: parts.includes("alt"),
  }
}

/** Whether `event` is `combo`: the key and exactly the modifiers it names. */
export function matchesHotkey(event: KeyboardEvent, combo: string): boolean {
  const want = parseHotkey(combo)

  const mod = event.metaKey || event.ctrlKey

  return (
    event.key.toLowerCase() === want.key &&
    mod === want.mod &&
    event.shiftKey === want.shift &&
    event.altKey === want.alt
  )
}
