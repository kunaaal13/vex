/** Pastes long enough to become a text file instead of composer text. Pure. */

/** Pasted text this size or larger (UTF-8 bytes) is attached as a `.txt` file. */
export const LONG_PASTE_BYTES = 32 * 1024

const encoder = new TextEncoder()

/** Whether pasted `text` is long enough to attach as a file. */
export function isLongPaste(text: string): boolean {
  // UTF-8 never takes fewer bytes than UTF-16 code units, nor more than three per unit, so most
  // pastes are decided without encoding them.
  if (text.length >= LONG_PASTE_BYTES) return true

  if (text.length * 3 < LONG_PASTE_BYTES) return false

  return encoder.encode(text).length >= LONG_PASTE_BYTES
}

const pad = (value: number) => String(value).padStart(2, "0")

/** The file name for a paste made at `at`, in local time: `pasted-20261114-0930.txt`. */
export function pastedFileName(at: Date): string {
  const day = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`

  return `pasted-${day}-${pad(at.getHours())}${pad(at.getMinutes())}.txt`
}
