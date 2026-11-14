import { ArrowDown } from "@/shared/ui/icons"

import { Button } from "./button"
import { IconTooltip } from "./tooltip"

/** Shown while the reader has scrolled up: back to the newest message. */
export function JumpToLatest({ visible, onJump }: { visible: boolean; onJump: () => void }) {
  if (!visible) return null

  return (
    <IconTooltip label="Jump to latest">
      <Button
        variant="outline"
        size="icon-sm"
        aria-label="Jump to latest"
        className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full shadow-md"
        onClick={onJump}
      >
        <ArrowDown aria-hidden="true" />
      </Button>
    </IconTooltip>
  )
}
