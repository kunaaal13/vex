import { INLINE_TYPES } from "@kriyabot/attachments/kinds"
import type { AttachmentRef } from "@kriyabot/protocol/attachments"
import { cn } from "cn"

import { ZoomableImage } from "@/shared/ui/image-viewer"

import { attachmentUrl } from "../model/attachment-url"
import { AttachmentChip } from "./attachment-chip"

/**
 * A sent message's files: images as a grid of thumbnails that open in the image viewer, every
 * other file as a chip that downloads it. Renders nothing when there are none.
 */
export function MessageAttachments({
  attachments,
  className,
}: {
  attachments: readonly AttachmentRef[] | undefined
  className?: string
}) {
  const images = (attachments ?? []).filter((ref) => INLINE_TYPES.has(ref.mime))

  const files = (attachments ?? []).filter((ref) => !INLINE_TYPES.has(ref.mime))

  if (images.length === 0 && files.length === 0) return null

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {images.length > 0 ? (
        <div
          className={cn(
            "grid gap-2",
            images.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-3",
          )}
        >
          {images.map((ref) => (
            <ZoomableImage
              key={ref.id}
              src={attachmentUrl(ref.id)}
              alt={ref.name}
              className={cn(
                "object-cover",
                images.length === 1 ? "max-h-80" : "aspect-square h-auto w-full",
              )}
            />
          ))}
        </div>
      ) : null}
      {files.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {files.map((ref) => (
            <AttachmentChip
              key={ref.id}
              name={ref.name}
              size={ref.size}
              mime={ref.mime}
              href={attachmentUrl(ref.id, true)}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
