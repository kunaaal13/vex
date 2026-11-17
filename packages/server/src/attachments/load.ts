import {
  attachmentNote,
  attachmentTextBlock,
  type LoadedAttachment,
  truncateText,
} from "@vex/core/attachments/content"
import { attachmentKind } from "@vex/core/attachments/kinds"
import type { AttachmentCaps } from "@vex/core/attachments/support"
import type { AttachmentRef } from "@vex/core/protocol/attachments"
import { errorMessage } from "@vex/core/shared/errors"

import { getAttachment, markdownKey, transcriptKey } from "./store"
import { transcribeAudio } from "./transcribe"

/** Reads a turn's attachments from R2 and makes each ready for the model. Effectful. */

/** The bindings loading needs, and whose files to read (a verified user id). */
export interface AttachmentDeps {
  bucket: R2Bucket
  ai: Ai
  userId: string
}

/** Images over this size are described in a note instead of sent (providers cap them near here). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

/** Raw bytes one turn may hold in memory for images and PDFs together. */
export const TURN_BYTES_BUDGET = 40 * 1024 * 1024

/** Whisper's input goes as base64 JSON; larger audio is noted rather than sent. */
const MAX_AUDIO_BYTES = 20 * 1024 * 1024

const VIDEO_NOTE =
  "video, which this engine cannot watch yet. Ask the user to describe it or attach its audio."

/** Text from R2 at `key`, or null when it is not there. */
async function cachedText(bucket: R2Bucket, key: string): Promise<string | null> {
  const object = await bucket.get(key)

  return object ? object.text() : null
}

/** A document (PDF, spreadsheet) as Markdown via Workers AI, cached in R2 beside the file. */
async function documentText(
  deps: AttachmentDeps,
  ref: AttachmentRef,
  bytes: ArrayBuffer,
): Promise<string> {
  const key = markdownKey(deps.userId, ref.id)
  const cached = await cachedText(deps.bucket, key)

  if (cached !== null) return cached

  const result = await deps.ai.toMarkdown({
    name: ref.name,
    blob: new Blob([bytes], { type: ref.mime }),
  })

  if (result.format === "error") throw new Error(result.error)

  await deps.bucket.put(key, result.data, { httpMetadata: { contentType: "text/markdown" } })

  return result.data
}

/** An audio file's words via Whisper, cached in R2 beside the file. */
async function audioText(
  deps: AttachmentDeps,
  ref: AttachmentRef,
  bytes: ArrayBuffer,
): Promise<string> {
  const key = transcriptKey(deps.userId, ref.id)
  const cached = await cachedText(deps.bucket, key)

  if (cached !== null) return cached

  const text = await transcribeAudio(deps.ai, new Uint8Array(bytes))

  await deps.bucket.put(key, text, { httpMetadata: { contentType: "text/plain" } })

  return text
}

const textOf = (ref: AttachmentRef, label: string, text: string): LoadedAttachment => ({
  ref,
  kind: "text",
  label,
  text: attachmentTextBlock(ref, label, truncateText(text)),
})

const noteOf = (ref: AttachmentRef, reason: string): LoadedAttachment => ({
  ref,
  kind: "note",
  note: attachmentNote(ref, reason),
})

/** One attachment, given what the model takes and how many raw bytes the turn has left. */
async function loadOne(
  deps: AttachmentDeps,
  claimed: AttachmentRef,
  caps: AttachmentCaps,
  budget: { left: number },
): Promise<LoadedAttachment> {
  const stored = await getAttachment(deps.bucket, deps.userId, claimed.id)

  if (!stored) return noteOf(claimed, "no longer available")

  // From here on, R2's name and type count, not what the message claimed.
  const { ref, body } = stored
  const kind = attachmentKind(ref.mime)

  if (kind === "video") return noteOf(ref, VIDEO_NOTE)

  if (kind === "image" && !caps.images) {
    return noteOf(ref, "an image, and this model cannot see images. Switch to a vision model.")
  }

  if (kind === "image" && ref.size > MAX_IMAGE_BYTES) {
    return noteOf(ref, "an image too large to show the model (over 10 MB)")
  }

  if (kind === "audio" && ref.size > MAX_AUDIO_BYTES) {
    return noteOf(ref, "audio too long to transcribe here (over 20 MB)")
  }

  const rawFile = kind === "image" || (kind === "pdf" && caps.pdfs)

  if (rawFile && ref.size > budget.left) {
    return noteOf(ref, "left out: this message's files are too large to send together")
  }

  const bytes = await body.arrayBuffer()

  if (rawFile) {
    budget.left -= bytes.byteLength

    return {
      ref,
      kind: kind === "image" ? "image" : "pdf",
      mime: ref.mime,
      data: new Uint8Array(bytes),
    }
  }

  if (kind === "text") return textOf(ref, "contents", new TextDecoder().decode(bytes))

  if (kind === "audio") {
    const transcript = await audioText(deps, ref, bytes)

    return transcript ? textOf(ref, "transcript", transcript) : noteOf(ref, "audio with no speech")
  }

  return textOf(ref, "converted to text", await documentText(deps, ref, bytes))
}

/**
 * The turn's attachments, ready for the model, by id. A file that fails to load becomes a note
 * naming the failure, so one bad file never fails the turn.
 */
export async function loadAttachments(
  deps: AttachmentDeps,
  refs: readonly AttachmentRef[],
  caps: AttachmentCaps,
): Promise<Map<string, LoadedAttachment>> {
  const budget = { left: TURN_BYTES_BUDGET }
  const loaded = new Map<string, LoadedAttachment>()

  // One at a time: the budget is spent newest first, and memory stays bounded.
  for (const ref of refs) {
    try {
      loaded.set(ref.id, await loadOne(deps, ref, caps, budget))
    } catch (cause) {
      console.error("attachment load failed", ref.id, errorMessage(cause, "unknown"))
      loaded.set(ref.id, noteOf(ref, "could not be read"))
    }
  }

  return loaded
}
