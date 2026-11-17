import { isSafeExternalUrl } from "./urls"

/** Spelling suggestions shown at most, best first. */
const MAX_SUGGESTIONS = 5

/** The parts of Electron's `ContextMenuParams` the menu is built from. */
export interface ContextMenuInput {
  isEditable: boolean
  selectionText: string
  misspelledWord: string
  dictionarySuggestions: string[]
  linkURL: string
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean }
}

/** The edit commands Electron runs on the focused page by role. */
export type EditRole = "cut" | "copy" | "paste" | "selectAll"

/** One entry of the native right-click menu, as data; the main process turns it into a `Menu`. */
export type ContextMenuEntry =
  | { kind: "suggestion"; word: string }
  | { kind: "no-suggestions" }
  | { kind: "add-to-dictionary"; word: string }
  | { kind: "copy-link"; url: string }
  | { kind: "edit"; role: EditRole; enabled: boolean }
  | { kind: "separator" }

/** Spelling fixes for a misspelled word in a text field, then "Add to dictionary". */
function spellingSection(input: ContextMenuInput): ContextMenuEntry[] {
  const word = input.misspelledWord

  if (!input.isEditable || word === "") return []

  const suggestions = input.dictionarySuggestions.slice(0, MAX_SUGGESTIONS)

  const entries: ContextMenuEntry[] = suggestions.map((suggestion) => ({
    kind: "suggestion",
    word: suggestion,
  }))

  if (entries.length === 0) entries.push({ kind: "no-suggestions" })

  entries.push({ kind: "add-to-dictionary", word })

  return entries
}

/** "Copy Link" for a web or mail link; the app's own page links are not worth copying. */
function linkSection(input: ContextMenuInput): ContextMenuEntry[] {
  if (!isSafeExternalUrl(input.linkURL)) return []

  return [{ kind: "copy-link", url: input.linkURL }]
}

/** Cut, Copy, Paste and Select All in a text field; Copy alone for selected page text. */
function editSection(input: ContextMenuInput): ContextMenuEntry[] {
  const flags = input.editFlags

  if (input.isEditable) {
    return [
      { kind: "edit", role: "cut", enabled: flags.canCut },
      { kind: "edit", role: "copy", enabled: flags.canCopy },
      { kind: "edit", role: "paste", enabled: flags.canPaste },
      { kind: "separator" },
      { kind: "edit", role: "selectAll", enabled: flags.canSelectAll },
    ]
  }

  if (input.selectionText.trim() === "") return []

  return [{ kind: "edit", role: "copy", enabled: flags.canCopy }]
}

/**
 * The native right-click menu for what was clicked: spelling fixes, then link, then edit
 * commands, separated. Empty when there is nothing to offer, so no menu shows.
 */
export function contextMenuEntries(input: ContextMenuInput): ContextMenuEntry[] {
  const sections = [spellingSection(input), linkSection(input), editSection(input)]
  const entries: ContextMenuEntry[] = []

  for (const section of sections) {
    if (section.length === 0) continue

    if (entries.length > 0) entries.push({ kind: "separator" })

    entries.push(...section)
  }

  return entries
}
