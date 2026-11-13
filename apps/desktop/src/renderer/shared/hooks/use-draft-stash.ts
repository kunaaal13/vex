import { useState } from "react"

import { readStash, saveStash } from "@/shared/lib/drafts"

import { useHotkey } from "./use-hotkey"
import { useOnChange } from "./use-on-change"

/** A conversation's ⌘S stash: whether one is waiting, and the action ⌘S runs. */
export interface DraftStash {
  stashed: boolean
  /** With text in the composer, stashes it and clears the composer; when empty, brings the stash back. */
  toggle: () => void
  /** Brings the stash back; text in the composer takes its place in the stash, so nothing is lost. */
  restore: () => void
}

/**
 * ⌘S sets the composer's text aside for this conversation (`key`, scoped to `userId`) and clears
 * it; ⌘S in an empty composer brings it back. Text only: attached files stay in the composer.
 */
export function useDraftStash(
  userId: string,
  key: string,
  draft: string,
  setDraft: (text: string) => void,
): DraftStash {
  const [stash, setStash] = useState(() => readStash(userId, key))

  useOnChange(JSON.stringify([userId, key]), () => setStash(readStash(userId, key)))

  function keep(text: string) {
    saveStash(userId, key, text)
    setStash(text)
  }

  function restore() {
    if (!stash) return

    keep(draft.trim() ? draft : "")
    setDraft(stash)
  }

  function toggle() {
    if (!draft.trim()) {
      restore()

      return
    }

    keep(draft)
    setDraft("")
  }

  useHotkey("mod+s", toggle, { whileTyping: true })

  return { stashed: stash.length > 0, toggle, restore }
}
