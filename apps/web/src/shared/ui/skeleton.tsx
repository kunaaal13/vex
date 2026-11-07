// Synara's skeleton (synara apps/web/src/components/ui/skeleton.tsx): a muted block with a
// slow diagonal sheen (animate-skeleton, defined in tokens.css). The sheen stops under
// reduced motion.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { cn } from "cn"
import type * as React from "react"

/** Placeholder block shown while content loads. Size it with className. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn(
        "animate-skeleton rounded-sm [--skeleton-highlight:--alpha(var(--color-white)/64%)] [background:linear-gradient(120deg,transparent_40%,var(--skeleton-highlight),transparent_60%)_var(--color-muted)_0_0/200%_100%_fixed] motion-reduce:animate-none dark:[--skeleton-highlight:--alpha(var(--color-white)/4%)]",
        className,
      )}
      {...props}
    />
  )
}

export { Skeleton }
