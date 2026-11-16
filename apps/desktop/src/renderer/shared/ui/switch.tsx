// Switch on Base UI Switch: the old app's compact ink-and-surface treatment.

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"

/** On/off toggle for a setting that applies immediately. */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full bg-accent shadow-[0_0_0_1px_var(--border)] transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 data-checked:bg-foreground data-disabled:cursor-not-allowed data-disabled:opacity-64",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none absolute top-0.5 left-0.5 size-3 rounded-full bg-foreground shadow-[0_1px_2px_rgb(0_0_0/0.3)] transition-[translate,background-color] duration-150 data-checked:translate-x-3 data-checked:bg-background motion-reduce:transition-none"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
