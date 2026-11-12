import { isUndefined } from "@kriyabot/shared/guards"

/**
 * Unsent text, scoped to an account and conversation; never persisted across sign-out. The map
 * is module state, so on the server it would be shared by every request: only the browser
 * writes it, and server reads always see an empty draft.
 */
const drafts = new Map<string, Map<string, string>>()

/** True in the browser, where module state belongs to one signed-in tab. */
function onClient(): boolean {
  return !isUndefined(globalThis.window)
}

/** Reads this account's unsent conversation text. */
export function readDraft(userId: string, key: string): string {
  return drafts.get(userId)?.get(key) ?? ""
}

/** Saves or removes this account's unsent conversation text; a no-op outside the browser. */
export function saveDraft(userId: string, key: string, text: string): void {
  if (!onClient()) return

  if (!text) {
    drafts.get(userId)?.delete(key)

    return
  }

  const account = drafts.get(userId) ?? new Map<string, string>()

  account.set(key, text)
  drafts.set(userId, account)
}

/** Erases private drafts when leaving an account. */
export function discardDrafts(userId: string): void {
  drafts.delete(userId)
}
