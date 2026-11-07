// Synara's switch (synara apps/web/src/components/ui/switch.tsx) on Base UI Switch: accent track
// when on, a 14%-ink border and 20%-ink fill when off, white thumb with a soft shadow.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"

/** On/off toggle for a setting that applies immediately. */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "inline-flex h-[calc(var(--thumb-size)+4px)] w-[calc(var(--thumb-size)*2)] shrink-0 cursor-pointer items-center rounded-full border p-px transition-[background-color,border-color] duration-200 outline-none [--thumb-size:--spacing(5)] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background data-checked:border-link data-checked:bg-link data-disabled:cursor-not-allowed data-disabled:opacity-64 data-unchecked:border-foreground/14 data-unchecked:bg-[color-mix(in_srgb,var(--foreground)_20%,var(--control))] sm:[--thumb-size:--spacing(4)]",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block aspect-square h-full rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-transform duration-200 ease-out data-checked:translate-x-[calc(var(--thumb-size)-4px)]"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
