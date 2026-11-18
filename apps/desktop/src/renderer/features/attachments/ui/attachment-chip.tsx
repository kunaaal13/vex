import { type AttachmentKind, attachmentKind, formatBytes } from "@vex/core/attachments/kinds"
import { cn } from "cn"

import { Button } from "@/shared/ui/button"
import {
  CircleAlert,
  Download,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  type IconComponent,
  RotateCw,
  X,
} from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

import type { AttachmentStatus } from "../model/use-attachments"

/** The icon for each kind of file, when there is no thumbnail. */
const KIND_ICONS: Record<AttachmentKind, IconComponent> = {
  image: FileImage,
  pdf: FileText,
  text: FileText,
  spreadsheet: FileSpreadsheet,
  audio: FileAudio,
  video: FileVideo,
}

/** The chip's thumbnail: the image itself when there is a preview, else the kind's icon. */
function ChipThumb({ mime, previewUrl }: { mime: string; previewUrl: string | null }) {
  const Icon = KIND_ICONS[attachmentKind(mime) ?? "text"]

  if (previewUrl) {
    return (
      <img src={previewUrl} alt="" className="size-9 shrink-0 rounded-md border object-cover" />
    )
  }

  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
      <Icon aria-hidden="true" className="size-4.5" />
    </span>
  )
}

/** The second line: size, upload progress, or what went wrong. */
function ChipDetail({
  size,
  status,
  progress,
  error,
}: {
  size: number
  status: AttachmentStatus
  progress: number
  error: string | null
}) {
  if (status === "failed") {
    return (
      <span className="flex min-w-0 items-center gap-1 text-destructive" title={error ?? undefined}>
        <CircleAlert aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">{error ?? "Upload failed."}</span>
      </span>
    )
  }

  if (status === "uploading") {
    return <span>{`Uploading… ${Math.round(progress * 100)}%`}</span>
  }

  return <span>{formatBytes(size)}</span>
}

/**
 * One attached file as a chip: thumbnail or type icon, name, size, and its state. In the
 * composer it shows upload progress or failure with retry and remove; in a message, `href`
 * makes it a download.
 */
export function AttachmentChip({
  name,
  size,
  mime,
  previewUrl = null,
  status = "done",
  progress = 0,
  error = null,
  href,
  onRemove,
  onRetry,
  className,
}: {
  name: string
  size: number
  mime: string
  /** An image preview (an object URL in the composer, `/api/attachments/<id>` in a message). */
  previewUrl?: string | null
  status?: AttachmentStatus
  /** Upload progress, 0 to 1, while `status` is `uploading`. */
  progress?: number
  error?: string | null
  /** Makes the chip a download link (`attachmentUrl(id, true)`). */
  href?: string
  onRemove?: () => void
  onRetry?: () => void
  className?: string
}) {
  const body = (
    <>
      <ChipThumb mime={mime} previewUrl={previewUrl} />
      <span className="flex min-w-0 flex-col text-left">
        <span className="truncate text-sm text-foreground" title={name}>
          {name}
        </span>
        <span className="text-xs text-muted-foreground">
          <ChipDetail size={size} status={status} progress={progress} error={error} />
        </span>
      </span>
      {href ? (
        <Download aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground" />
      ) : null}
    </>
  )

  const frame = cn(
    "relative flex w-56 max-w-full min-w-0 items-center gap-2 overflow-hidden rounded-lg border bg-background p-1.5 pr-2",
    status === "failed" ? "border-destructive/40" : "border-border",
    className,
  )

  return (
    <div className={frame}>
      {href ? (
        <a
          href={href}
          download={name}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          aria-label={`Download ${name}`}
        >
          {body}
        </a>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2">{body}</span>
      )}
      {status === "failed" && onRetry ? (
        <IconTooltip label="Retry">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onRetry}
            aria-label={`Retry uploading ${name}`}
          >
            <RotateCw aria-hidden="true" className="size-3.5" />
          </Button>
        </IconTooltip>
      ) : null}
      {onRemove ? (
        <IconTooltip label="Remove">
          <Button variant="ghost" size="icon-xs" onClick={onRemove} aria-label={`Remove ${name}`}>
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        </IconTooltip>
      ) : null}
      {status === "uploading" ? (
        <progress
          aria-hidden="true"
          value={progress}
          max={1}
          className="absolute inset-x-0 bottom-0 h-0.5 w-full appearance-none bg-transparent [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-primary"
        />
      ) : null}
    </div>
  )
}
