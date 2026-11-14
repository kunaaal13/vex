import { cn } from "cn"

import { GitBranch } from "@/shared/ui/icons"

/** A git branch name, small and monospaced, with the branch glyph. */
export function BranchChip({ branch, className }: { branch: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1 font-mono text-2xs text-muted-foreground",
        className,
      )}
    >
      <GitBranch aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{branch}</span>
    </span>
  )
}
