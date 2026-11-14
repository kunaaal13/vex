import { cn } from "cn"

/** How many blocks the bar has, like GitHub's. */
const BLOCKS = 5

/**
 * A file's change at a glance: five small blocks, green for added and red for removed lines in
 * proportion, grey for the rest. Any change gets at least one block of its colour.
 */
export function DiffstatBar({ added, removed }: { added: number; removed: number }) {
  const total = added + removed
  const green = total === 0 ? 0 : Math.max(added > 0 ? 1 : 0, Math.round((added / total) * BLOCKS))
  const red =
    total === 0
      ? 0
      : Math.min(
          BLOCKS - green,
          Math.max(removed > 0 ? 1 : 0, Math.round((removed / total) * BLOCKS)),
        )

  return (
    <span className="flex shrink-0 gap-px" aria-hidden="true">
      {Array.from({ length: BLOCKS }, (_, index) => (
        <span
          key={index}
          className={cn(
            "size-1.5 rounded-[1.5px]",
            index < green && "bg-success",
            index >= green && index < green + red && "bg-destructive",
            index >= green + red && "bg-foreground/15",
          )}
        />
      ))}
    </span>
  )
}
