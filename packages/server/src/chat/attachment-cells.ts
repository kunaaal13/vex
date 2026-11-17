import { HtmlView } from "@vex/core/attachments/html-view-schema"
import { type AttachmentRef, AttachmentRefs } from "@vex/core/attachments/schema"

/** A `tool_end` event's `view` cell → the view (none when empty or unreadable). */
export function storedViews(cell: string | null): HtmlView[] {
  if (!cell) return []

  const view = HtmlView.safeParse(JSON.parse(cell))

  return view.success ? [view.data] : []
}

/** A `queued.attachments` cell → its references (none when empty or unreadable). */
export function queuedAttachments(cell: string | null): AttachmentRef[] {
  if (!cell) return []

  return AttachmentRefs.safeParse(JSON.parse(cell)).data ?? []
}
