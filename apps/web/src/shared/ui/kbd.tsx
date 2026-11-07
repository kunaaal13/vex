// Synara's keyboard hints (synara apps/web/src/components/ui/kbd.tsx). ShortcutKbd is the
// capsule every shortcut hint uses in Synara (menus, palette, tooltips, dialogs).
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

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
}: {
  keys: string
  label?: string
  className?: string
}) {
  return (
    <Kbd
      aria-label={label ?? keys}
      className={cn(
        "h-5 gap-0.5 rounded-full bg-foreground/5 px-2 text-2xs text-foreground/80 dark:bg-foreground/12",
        className,
      )}
    >
      {keys}
    </Kbd>
  )
}

export { Kbd, KbdGroup, ShortcutKbd }
