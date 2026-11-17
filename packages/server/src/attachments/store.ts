import { attachmentKind, MAX_NAME_LENGTH } from "@vex/core/attachments/kinds"
import {
  type AttachmentId,
  type AttachmentRef,
  MAX_ATTACHMENT_BYTES,
} from "@vex/core/protocol/attachments"
import { isString } from "@vex/core/shared/guards"

/** Attachments in R2 (the `BLOBS` bucket), under the owner's prefix. Effectful. */

/** The R2 key of a user's attachment. `userId` must come from a verified session or DO name. */
export function attachmentKey(userId: string, id: AttachmentId): string {
  return `u/${userId}/attachments/${id}`
}

/** Where an audio file's transcript is cached, beside the file. */
export function transcriptKey(userId: string, id: AttachmentId): string {
  return `${attachmentKey(userId, id)}.transcript`
}

/** Where a document's text conversion is cached, beside the file. */
export function markdownKey(userId: string, id: AttachmentId): string {
  return `${attachmentKey(userId, id)}.md`
}

/** Stores an upload. `name` must be a `safeFileName` and `mime` an allowed type. */
export async function putAttachment(
  bucket: R2Bucket,
  userId: string,
  file: { name: string; mime: string; bytes: ArrayBuffer },
): Promise<AttachmentRef> {
  const id = crypto.randomUUID()

  await bucket.put(attachmentKey(userId, id), file.bytes, {
    httpMetadata: { contentType: file.mime },
    customMetadata: { name: file.name },
  })

  return { id, name: file.name, mime: file.mime, size: file.bytes.byteLength }
}

/** An R2 object → the reference it was stored as, or null when its metadata is not ours. */
function refOf(id: AttachmentId, object: R2Object): AttachmentRef | null {
  const name = object.customMetadata?.name
  const mime = object.httpMetadata?.contentType

  if (!isString(name) || !isString(mime) || !attachmentKind(mime)) return null

  if (object.size > MAX_ATTACHMENT_BYTES || name.length > MAX_NAME_LENGTH) return null

  return { id, name, mime, size: object.size }
}

/** The stored reference for an id, read from R2 metadata (never the client's copy); null if gone. */
export async function headAttachment(
  bucket: R2Bucket,
  userId: string,
  id: AttachmentId,
): Promise<AttachmentRef | null> {
  const object = await bucket.head(attachmentKey(userId, id))

  return object ? refOf(id, object) : null
}

/** A stored attachment with its body, or null when it is not there. */
export async function getAttachment(
  bucket: R2Bucket,
  userId: string,
  id: AttachmentId,
): Promise<{ ref: AttachmentRef; body: R2ObjectBody } | null> {
  const object = await bucket.get(attachmentKey(userId, id))
  const ref = object ? refOf(id, object) : null

  return object && ref ? { ref, body: object } : null
}
