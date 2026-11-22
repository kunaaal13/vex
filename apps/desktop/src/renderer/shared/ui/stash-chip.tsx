import { desktopBridge } from "@/shared/lib/desktop"
import { keyLabels } from "@/shared/lib/shortcuts"
import { Archive } from "@/shared/ui/icons"

/** Over the composer while a stash waits; clicking or the platform shortcut restores it. */
export function StashChip({ onRestore }: { onRestore: () => void }) {
  const platform = desktopBridge()?.platform
  const mac = platform ? platform === "darwin" : /mac/i.test(navigator.platform)
  const shortcut = keyLabels("mod+s", mac).join(mac ? "" : "+")

  return (
    <button
      type="button"
      onClick={onRestore}
      title="Put the stashed draft back in the composer"
      className="flex w-fit items-center gap-1.5 justify-self-start rounded-full bg-secondary px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:focus-ring pointer-coarse:min-h-11"
    >
      <Archive className="size-3.5" aria-hidden="true" />
      Stashed draft · {shortcut} to restore
    </button>
  )
}
