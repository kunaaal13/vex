/**
 * Every keyboard shortcut the app has, grouped as the cheat sheet (⌘/) lists them. Keep this in
 * step with the `useHotkey` calls and editor key handlers it describes. Pure.
 */

export interface Shortcut {
  /** Key combos in `useHotkey` form (`"mod+k"`); several mean "any of these". */
  keys: readonly string[]
  label: string
}

export interface ShortcutGroup {
  title: string
  shortcuts: readonly Shortcut[]
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: "Anywhere",
    shortcuts: [
      { keys: ["mod+k"], label: "Search, or ask Vector" },
      { keys: ["mod+b"], label: "Show or hide the sidebar" },
      { keys: ["mod+1"], label: "Open the 1st…9th bot (⌘1–⌘9)" },
      { keys: ["mod+/", "?"], label: "Keyboard shortcuts" },
    ],
  },
  {
    title: "Chat",
    shortcuts: [
      { keys: ["mod+j"], label: "Switch chat" },
      { keys: ["mod+f"], label: "Find in this chat" },
      { keys: ["enter", "shift+enter"], label: "Next or previous match (in Find)" },
      { keys: ["1"], label: "Answer an approval card with its number (1–5)" },
    ],
  },
  {
    title: "Composer",
    shortcuts: [
      { keys: ["enter"], label: "Send" },
      { keys: ["shift+enter"], label: "New line" },
      { keys: ["arrowup", "arrowdown"], label: "Earlier or later prompts (empty composer)" },
      { keys: ["tab", "arrowright"], label: "Take the suggested next prompt (empty composer)" },
      { keys: ["mod+s"], label: "Stash the draft, or bring it back" },
      { keys: ["mod+shift+m"], label: "Cycle approval mode (Advanced Mode)" },
      { keys: ["mod+shift+v"], label: "Paste a long text as text, not a file" },
      { keys: ["escape"], label: "Stop voice input" },
    ],
  },
  {
    title: "Inbox",
    shortcuts: [
      { keys: ["j", "k"], label: "Next or previous item" },
      { keys: ["e"], label: "Mark a chat done" },
      { keys: ["p"], label: "Pin or unpin a chat" },
      { keys: ["s"], label: "Snooze until later" },
      { keys: ["a"], label: "Run a card's main action" },
      { keys: ["x"], label: "Dismiss a card" },
      { keys: ["o"], label: "Open a card's chat" },
    ],
  },
]

const KEY_NAMES: Record<string, string> = {
  enter: "↵",
  escape: "Esc",
  arrowup: "↑",
  arrowdown: "↓",
  arrowright: "→",
  tab: "Tab",
  shift: "⇧",
  alt: "⌥",
}

/** `"mod+shift+v"` → `["⌘", "⇧", "V"]` on a Mac, `["Ctrl", "⇧", "V"]` elsewhere. */
export function keyLabels(combo: string, mac: boolean): string[] {
  return combo.split("+").map((part) => {
    if (part === "mod") return mac ? "⌘" : "Ctrl"

    return KEY_NAMES[part] ?? (part.length === 1 ? part.toUpperCase() : part)
  })
}
