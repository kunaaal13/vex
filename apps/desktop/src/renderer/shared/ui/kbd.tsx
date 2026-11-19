// Keyboard hints.

import { cn } from "cn"
import type * as React from "react"

/** One key. */
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "pointer-events-none inline-flex h-5 min-w-5 items-center justify-center gap-1 rounded bg-muted px-1 font-sans text-md leading-snug font-medium text-muted-foreground select-none [&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      {...props}
    />
  )
}

/** Several keys side by side. */
function KbdGroup({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  )
}

/** A whole chord such as "⌘K" in one capsule; screen readers hear `label` when given. */
function ShortcutKbd({
  keys,
  label,
  className,
  ...props
}: Omit<React.ComponentProps<"kbd">, "children"> & { keys: string; label?: string }) {
  return (
    <Kbd
      {...props}
      aria-label={label ?? keys}
      className={cn("h-5 gap-0.5 rounded-full bg-hover px-2 text-2xs text-foreground", className)}
    >
      {keys}
    </Kbd>
  )
}

export { Kbd, KbdGroup, ShortcutKbd }
