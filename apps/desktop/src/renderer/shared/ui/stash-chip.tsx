import { Archive } from "@/shared/ui/icons"

/** Over the composer while a ⌘S stash waits: clicking it, or ⌘S in an empty composer, restores it. */
export function StashChip({ onRestore }: { onRestore: () => void }) {
  return (
    <button
      type="button"
      onClick={onRestore}
      title="Put the stashed draft back in the composer"
      className="flex w-fit items-center gap-1.5 justify-self-start rounded-full bg-secondary px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Archive className="size-3.5" aria-hidden="true" />
      Stashed draft · ⌘S to restore
    </button>
  )
}
