// Synara's empty state (synara apps/web/src/components/ui/empty.tsx): centred icon tile, title,
// one line of guidance and an action. `bordered` adds the dashed settings outline
// (settingsPanelStyles.ts SETTINGS_EMPTY_STATE_CLASS_NAME).
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { cn } from "cn"
import type * as React from "react"

/** Empty-state container. */
function Empty({
  className,
  bordered = false,
  ...props
}: React.ComponentProps<"div"> & { bordered?: boolean }) {
  return (
    <div
      data-slot="empty"
      className={cn(
        "flex min-w-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center text-balance md:p-12",
        bordered ? "rounded-xl border border-dashed border-border" : null,
        className,
      )}
      {...props}
    />
  )
}

/** Small raised tile holding a lucide icon. */
function EmptyIcon({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-icon"
      aria-hidden="true"
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-card text-foreground shadow-sm/5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5",
        className,
      )}
      {...props}
    />
  )
}

/** What is empty. */
function EmptyTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-title"
      className={cn("text-lg leading-tight font-semibold", className)}
      {...props}
    />
  )
}

/** What to do next. */
function EmptyDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="empty-description"
      className={cn(
        "max-w-sm text-md leading-snug text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-foreground",
        className,
      )}
      {...props}
    />
  )
}

export { Empty, EmptyDescription, EmptyIcon, EmptyTitle }
