// Segmented control on Base UI ToggleGroup + Toggle: a sunken track with a raised selected item.

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group"
import { isNonEmptyString } from "@vex/core/shared/guards"
import { cn } from "cn"

/** Track holding the segments; exactly one stays selected. */
function SegmentedControl({
  className,
  value,
  onValueChange,
  ...props
}: Omit<ToggleGroupPrimitive.Props, "value" | "defaultValue" | "onValueChange" | "multiple"> & {
  value: string
  onValueChange: (value: string) => void
}) {
  return (
    <ToggleGroupPrimitive
      data-slot="segmented-control"
      value={[value]}
      // Base UI reports [] when the active segment is pressed again; keep the current choice.
      onValueChange={([next]) => {
        if (isNonEmptyString(next)) onValueChange(next)
      }}
      className={cn(
        "inline-flex h-8 items-center gap-0.5 rounded-[8px] border border-border bg-secondary p-0.5 sm:h-7 pointer-coarse:h-12.5",
        className,
      )}
      {...props}
    />
  )
}

/** One segment. */
function SegmentedControlItem({ className, ...props }: TogglePrimitive.Props & { value: string }) {
  return (
    <TogglePrimitive
      data-slot="segmented-control-item"
      className={cn(
        "inline-flex h-full cursor-pointer items-center justify-center gap-1.5 rounded-[6px] px-3 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60 pointer-coarse:min-w-11 disabled:pointer-events-none disabled:opacity-64 data-pressed:bg-popover data-pressed:text-foreground data-pressed:shadow-xs/5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      {...props}
    />
  )
}

export { SegmentedControl, SegmentedControlItem }
