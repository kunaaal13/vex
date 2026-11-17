import { isString } from "@vex/core/shared/guards"

/** Release notes longer than this are cut, for a short popover. */
const MAX_NOTES = 1500

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
}

/** One release's notes, as electron-updater gives them for each version in between. */
export interface ReleaseNote {
  version: string
  note: string | null
}

/** Turns HTML release notes into plain text: tags dropped, block ends kept as line breaks. */
export function plainText(html: string): string {
  const text = html
    .replaceAll(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replaceAll(/<br\s*\/?>/gi, "\n")
    .replaceAll(/<\/(p|div|h[1-6]|li|ul|ol|pre|blockquote)>/gi, "\n")
    .replaceAll(/<li[^>]*>/gi, "• ")
    .replaceAll(/<[^>]*>/g, "")
    .replaceAll(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)

  return text
    .split("\n")
    .map((line) => line.replaceAll(/[ \t]+/g, " ").trim())
    .join("\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim()
}

/**
 * The release notes of a downloaded update as short plain text: one release's notes as they are,
 * several (the user skipped versions) each under its version.
 */
export function updateNotes(notes: string | readonly ReleaseNote[] | null | undefined): string {
  if (!notes) return ""

  const text = isString(notes)
    ? plainText(notes)
    : notes
        .flatMap((release) => {
          const body = plainText(release.note ?? "")

          return body === "" ? [] : [`${release.version}\n${body}`]
        })
        .join("\n\n")

  if (text.length <= MAX_NOTES) return text

  return `${text.slice(0, MAX_NOTES).trimEnd()}…`
}
