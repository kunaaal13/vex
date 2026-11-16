/**
 * Keys this app wrote before it was renamed from Kriya. A value stored under an old key is read
 * once and written back under the new one, so a rename never costs a user their theme, their
 * collapsed sidebar or the text they had not sent yet. Nothing is deleted from the old key: a
 * downgrade still finds it.
 */

/** The key's name before the rename, or null when it never had one. */
export function legacyKeyOf(key: string): string | null {
  if (key.startsWith("vex-")) return `kriyabot-${key.slice("vex-".length)}`

  if (key.startsWith("vex:")) return `kriyabot:${key.slice("vex:".length)}`

  return null
}

/**
 * Reads `key`, falling back to its pre-rename name. A value found under the old key is copied to
 * the new one, so the next read is a plain hit. `null` when neither holds anything.
 */
export function readWithLegacy(key: string, storage: Storage): string | null {
  const stored = storage.getItem(key)

  if (stored !== null) return stored

  const legacy = legacyKeyOf(key)

  if (legacy === null) return null

  const previous = storage.getItem(legacy)

  if (previous === null) return null

  try {
    storage.setItem(key, previous)
  } catch {
    // Storage blocked or full: the old value still answers this read.
  }

  return previous
}
