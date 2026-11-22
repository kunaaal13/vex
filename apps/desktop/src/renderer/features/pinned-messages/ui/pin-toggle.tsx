import { cn } from "cn"

import { Button } from "@/shared/ui/button"
import { Pin, PinOff } from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

/**
 * A message's pin action: shown on hover, and kept in view (tinted) while the message is pinned.
 * The parent row sets `group/message`.
 */
export function PinToggle({
  pinned,
  onToggle,
  className,
}: {
  pinned: boolean
  onToggle: () => void
  className?: string
}) {
  const label = pinned ? "Unpin message" : "Pin message"
  const Icon = pinned ? PinOff : Pin

  return (
    <IconTooltip label={label}>
      <Button
        variant="ghost"
        size="icon-xs"
        className={cn(
          "text-muted-foreground focus-visible:opacity-100 pointer-coarse:opacity-100",
          pinned
            ? "bg-secondary text-foreground opacity-100"
            : "opacity-0 group-hover/message:opacity-100",
          className,
        )}
        aria-label={label}
        aria-pressed={pinned}
        onClick={onToggle}
      >
        <Icon aria-hidden="true" />
      </Button>
    </IconTooltip>
  )
}
