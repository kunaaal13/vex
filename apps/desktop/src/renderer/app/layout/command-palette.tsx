import { lazy, Suspense, useState } from "react"

import { useHotkey } from "@/shared/hooks/use-hotkey"
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog"

const Palette = lazy(() =>
  import("./command-palette-dialog").then((module) => ({ default: module.CommandPaletteDialog })),
)

/**
 * Keeps the shortcut ready while loading the palette's search UI only on first use. Once loaded
 * it stays mounted, so closing it plays its exit instead of vanishing.
 */
export function CommandPalette({
  userId,
  open,
  onOpenChange,
  onShowShortcuts,
}: {
  userId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onShowShortcuts: () => void
}) {
  const [used, setUsed] = useState(open)

  useHotkey("mod+k", () => onOpenChange(!open))

  if (open && !used) setUsed(true)

  if (!used) return null

  return (
    <Suspense
      fallback={
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent instant>
            <DialogTitle>Go to</DialogTitle>
            <output>Loading commands…</output>
          </DialogContent>
        </Dialog>
      }
    >
      <Palette
        userId={userId}
        open={open}
        onOpenChange={onOpenChange}
        onShowShortcuts={onShowShortcuts}
      />
    </Suspense>
  )
}
