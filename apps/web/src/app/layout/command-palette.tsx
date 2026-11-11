import { lazy, Suspense } from "react"

import { useHotkey } from "@/shared/hooks/use-hotkey"
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog"

const Palette = lazy(() =>
  import("./command-palette-dialog").then((module) => ({ default: module.CommandPaletteDialog })),
)

/** Keeps the shortcut ready while loading the palette's search UI only on first use. */
export function CommandPalette({
  userId,
  open,
  onOpenChange,
}: {
  userId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  useHotkey("mod+k", () => onOpenChange(!open))

  if (!open) return null

  return (
    <Suspense
      fallback={
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>Go to</DialogTitle>
            <output>Loading commands…</output>
          </DialogContent>
        </Dialog>
      }
    >
      <Palette userId={userId} open={open} onOpenChange={onOpenChange} />
    </Suspense>
  )
}
