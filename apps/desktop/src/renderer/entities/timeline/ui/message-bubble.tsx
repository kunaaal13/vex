// The one user message bubble. Chat and rooms both draw a person's message here, so the fill,
// corner, width and type size stay one thing instead of two drifting copies.

import { cn } from "cn"
import type * as React from "react"

/**
 * A person's message: the user-message fill and corner, capped at 80% of the column, body text.
 * Spread `div` props for anchors and data attributes; the caller places it (`justify-end`).
 */
export function MessageBubble({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="message-bubble"
      className={cn(
        "relative grid max-w-[80%] min-w-0 gap-1 rounded-(--radius-user-message) bg-user-message px-3.5 py-2.5 text-sm squircle",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}
