// Synara's spinners (synara apps/web/src/components/ui/spinner.tsx). Spinner is the plain
// loading indicator; LiveStatusSpinner steps at 20 fps (animate-spin-stepped) so many live rows
// in a list repaint on shared frames, and it stops under reduced motion.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { cn } from "cn"
import { Loader2Icon, LoaderIcon } from "lucide-react"
import type * as React from "react"

/** Loading indicator announced to screen readers as `label`. */
function Spinner({
  className,
  label = "Loading",
  ...props
}: React.ComponentProps<typeof Loader2Icon> & { label?: string }) {
  return (
    <output aria-label={label} className="inline-flex">
      <Loader2Icon
        aria-hidden="true"
        className={cn("size-4 animate-spin motion-reduce:animate-none", className)}
        {...props}
      />
    </output>
  )
}

/** Decorative spinner for a live run in a list row; pair it with visible status text. */
function LiveStatusSpinner({ className }: { className?: string }) {
  return (
    <LoaderIcon
      aria-hidden="true"
      className={cn("size-3.5 animate-spin-stepped motion-reduce:animate-none", className)}
    />
  )
}

export { LiveStatusSpinner, Spinner }
