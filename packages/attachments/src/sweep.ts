/** Which stored uploads nothing refers to any more. Pure. */

/** How old an unreferenced upload must be before it goes: a day leaves time to send a draft. */
export const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000

/** An object under `u/<userId>/attachments/`: its key and when it was written (ms). */
export interface StoredObject {
  key: string
  uploaded: number
}

/** The attachment id a key belongs to; cached conversions (`<id>.md`, `<id>.transcript`) count. */
export function attachmentIdOfKey(key: string): string {
  const file = key.slice(key.lastIndexOf("/") + 1)
  const dot = file.indexOf(".")

  return dot === -1 ? file : file.slice(0, dot)
}

/** Keys of uploads older than `ORPHAN_AGE_MS` whose id no chat or room refers to. */
export function orphanKeys(
  objects: readonly StoredObject[],
  referenced: ReadonlySet<string>,
  now: number,
): string[] {
  return objects
    .filter((object) => now - object.uploaded >= ORPHAN_AGE_MS)
    .filter((object) => !referenced.has(attachmentIdOfKey(object.key)))
    .map((object) => object.key)
}
