import { z } from "zod"

/** The most files one message may carry. */
export const MAX_ATTACHMENTS = 10

/** The largest file `POST /api/attachments` accepts: 25 MiB. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

/** An uploaded file's id: the last segment of its R2 key and of `/api/attachments/<id>`. */
export const AttachmentId = z.uuid()

export type AttachmentId = z.infer<typeof AttachmentId>

/**
 * A file attached to a message, by reference: the bytes stay in R2 (`u/<userId>/attachments/<id>`).
 * `name` and `mime` are what the upload stored, not what a client claims later.
 */
export const AttachmentRef = z.object({
  id: AttachmentId,
  name: z.string().min(1).max(200),
  mime: z.string().min(1).max(200),
  size: z.int().nonnegative().max(MAX_ATTACHMENT_BYTES),
})

export type AttachmentRef = z.infer<typeof AttachmentRef>

/** A message's attachments, at most `MAX_ATTACHMENTS`. */
export const AttachmentRefs = z
  .array(AttachmentRef)
  .max(MAX_ATTACHMENTS, `Attach at most ${MAX_ATTACHMENTS} files to one message`)

export type AttachmentRefs = z.infer<typeof AttachmentRefs>
