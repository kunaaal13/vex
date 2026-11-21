import { cn } from "cn"

import { ArrowDown } from "@/shared/ui/icons"

import { Button } from "./button"
import { IconTooltip } from "./tooltip"

/**
 * Back to the newest message, shown while the reader has scrolled up. It stays mounted and fades
 * in and out (a short lift on the hover timing) instead of popping; hidden, it is inert, so it
 * takes no clicks and no focus.
 */
export function JumpToLatest({
  visible,
  onJump,
  className,
}: {
  visible: boolean
  onJump: () => void
  className?: string | undefined
}) {
  return (
    <IconTooltip label="Jump to latest">
      <Button
        variant="outline"
        size="icon-sm"
        aria-label="Jump to latest"
        inert={!visible}
        data-visible={visible || undefined}
        className={cn(
          "absolute bottom-3 left-1/2 z-10 -translate-x-1/2 translate-y-1 rounded-full bg-popover opacity-0 shadow-popover transition-[opacity,translate,scale] duration-(--motion-popover) ease-out data-visible:translate-y-0 data-visible:opacity-100 motion-reduce:translate-y-0",
          className,
        )}
        onClick={onJump}
      >
        <ArrowDown aria-hidden="true" />
      </Button>
    </IconTooltip>
  )
}
