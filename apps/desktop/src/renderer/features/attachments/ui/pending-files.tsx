import type { Attachments } from "../model/use-attachments"
import { AttachmentChip } from "./attachment-chip"

/** Files picked for the next message: a chip each (upload state, remove, retry), and any error. */
export function PendingFiles({ files }: { files: Attachments }) {
  return (
    <div className="grid gap-1.5">
      {files.items.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {files.items.map((item) => (
            <AttachmentChip
              key={item.key}
              name={item.name}
              size={item.size}
              mime={item.mime}
              previewUrl={item.previewUrl}
              status={item.status}
              progress={item.progress}
              error={item.error}
              onRemove={() => files.remove(item.key)}
              onRetry={() => files.retry(item.key)}
            />
          ))}
        </div>
      ) : null}
      {files.error ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          {files.error}
          <button
            type="button"
            className="cursor-pointer text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:focus-ring pointer-coarse:min-h-11"
            onClick={files.dismissError}
          >
            Dismiss
          </button>
        </p>
      ) : null}
    </div>
  )
}
