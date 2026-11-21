// Switch on Base UI Switch: the old app's compact ink-and-surface treatment. The track carries
// the 3:1 control edge, so the off state reads as a control and not a hairline.

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"

/** On/off toggle for a setting that applies immediately. */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border border-control-edge bg-accent transition-colors duration-(--motion-hover) ease-out outline-none focus-visible:focus-ring pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-11 data-checked:border-foreground pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 data-checked:bg-foreground data-disabled:cursor-not-allowed data-disabled:opacity-64",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none absolute top-px left-px size-3 rounded-full bg-foreground shadow-control transition-[translate,background-color] duration-(--motion-hover) ease-out data-checked:translate-x-3 data-checked:bg-background motion-reduce:transition-none"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
