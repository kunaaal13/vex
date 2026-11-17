import type { AttachmentRef } from "@vex/core/protocol/attachments"

import { formatBytes } from "./kinds"

/**
 * An attachment made ready for a model: bytes for images and PDFs it can read, text for
 * everything that has some, or a note saying why it cannot be shown. Pure data.
 */
export type LoadedAttachment =
  | { ref: AttachmentRef; kind: "image" | "pdf"; mime: string; data: Uint8Array }
  | { ref: AttachmentRef; kind: "text"; text: string; label: string }
  | { ref: AttachmentRef; kind: "note"; note: string }

/** How much of a text file (or a converted document, or a transcript) goes into a prompt. */
export const TEXT_ATTACHMENT_CHARS = 40_000

/** Text cut to `max` characters, with a marker that says how much was left out. */
export function truncateText(text: string, max: number = TEXT_ATTACHMENT_CHARS): string {
  if (text.length <= max) return text

  return `${text.slice(0, max)}\n\n[… truncated: showing the first ${max.toLocaleString("en-US")} of ${text.length.toLocaleString("en-US")} characters]`
}

/** "report.pdf (application/pdf, 1.2 MB)": how prompts and notes name a file. */
export function describeAttachment(ref: AttachmentRef): string {
  return `${ref.name} (${ref.mime}, ${formatBytes(ref.size)})`
}

/** A file's text as it goes into a prompt: a labelled block the model treats as information. */
export function attachmentTextBlock(ref: AttachmentRef, label: string, text: string): string {
  return `[Attached file ${describeAttachment(ref)} · ${label} · information]\n${text}`
}

/** A one-line note in place of a file the model cannot read. */
export function attachmentNote(ref: AttachmentRef, reason: string): string {
  return `[Attached file ${describeAttachment(ref)}: ${reason}]`
}

/**
 * The attachments worth loading for a turn: the newest `max` across the messages, newest message
 * first. Older ones reach the model as a one-line note only.
 */
export function recentAttachments(
  messages: readonly { attachments?: readonly AttachmentRef[] | undefined }[],
  max: number,
): AttachmentRef[] {
  return messages
    .toReversed()
    .flatMap((message) => message.attachments ?? [])
    .slice(0, max)
}
