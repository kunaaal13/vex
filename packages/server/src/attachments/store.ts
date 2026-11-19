import { attachmentKind, MAX_NAME_LENGTH } from "@vex/core/attachments/kinds"
import {
  type AttachmentId,
  type AttachmentRef,
  MAX_ATTACHMENT_BYTES,
} from "@vex/core/attachments/schema"
import { isString } from "@vex/core/utils/guards"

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
/** Whether a conditional read returned the bytes or only the metadata its precondition refused. */
function carriesBody(object: R2Object | R2ObjectBody): object is R2ObjectBody {
  return "body" in object
}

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

/** A stored attachment with its body and `ETag`, or null when it is not there. */
export async function getAttachment(
  bucket: R2Bucket,
  userId: string,
  id: AttachmentId,
): Promise<{ ref: AttachmentRef; etag: string; body: R2ObjectBody } | null>

/**
 * The same, for a caller that revalidates: R2 answers with the object's metadata alone when the
 * caller's own copy is still current, so `body` is null and the `etag` is all it needs.
 */
export async function getAttachment(
  bucket: R2Bucket,
  userId: string,
  id: AttachmentId,
  revalidate: Headers,
): Promise<{ ref: AttachmentRef; etag: string; body: R2ObjectBody | null } | null>

export async function getAttachment(
  bucket: R2Bucket,
  userId: string,
  id: AttachmentId,
  revalidate?: Headers,
): Promise<{ ref: AttachmentRef; etag: string; body: R2ObjectBody | null } | null> {
  const key = attachmentKey(userId, id)
  const object = revalidate ? await bucket.get(key, { onlyIf: revalidate }) : await bucket.get(key)
  const ref = object ? refOf(id, object) : null

  if (!object || !ref) return null

  // A failed precondition comes back as metadata with no body; the caller's copy is current.
  if (!carriesBody(object)) return { ref, etag: object.httpEtag, body: null }

  return { ref, etag: object.httpEtag, body: object }
}
