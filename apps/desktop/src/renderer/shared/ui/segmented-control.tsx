// Segmented control on Base UI RadioGroup + Radio: a single choice, so it is a radio group to
// assistive technology (arrow keys move and select, Tab leaves the group). The chosen segment is
// marked by fill, edge and weight together, not by ink alone: `bg-selected` on a 3:1
// `border-control-edge`, in medium weight beside normal-weight neighbours.

import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { isNonEmptyString } from "@vex/core/shared/guards"
import { cn } from "cn"

/** Track holding the segments; exactly one stays selected. Name it with `aria-label`. */
function SegmentedControl({
  className,
  value,
  onValueChange,
  ...props
}: Omit<RadioGroupPrimitive.Props<string>, "value" | "defaultValue" | "onValueChange"> & {
  value: string
  onValueChange: (value: string) => void
}) {
  return (
    <RadioGroupPrimitive
      data-slot="segmented-control"
      value={value}
      onValueChange={(next) => {
        if (isNonEmptyString(next)) onValueChange(next)
      }}
      className={cn(
        "inline-flex h-8 items-center gap-0.5 rounded-md border border-border bg-secondary p-0.5 sm:h-7 pointer-coarse:h-12.5",
        className,
      )}
      {...props}
    />
  )
}

/** One segment. */
function SegmentedControlItem({
  className,
  ...props
}: RadioPrimitive.Root.Props<string> & { value: string }) {
  return (
    <RadioPrimitive.Root
      data-slot="segmented-control-item"
      className={cn(
        "inline-flex h-full cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-transparent px-3 text-xs font-normal whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:text-foreground focus-visible:focus-ring-inset pointer-coarse:min-w-11 data-disabled:pointer-events-none data-disabled:opacity-64 data-checked:border-control-edge data-checked:bg-selected data-checked:font-medium data-checked:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      {...props}
    />
  )
}

export { SegmentedControl, SegmentedControlItem }
