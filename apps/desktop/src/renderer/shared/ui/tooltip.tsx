// Tooltip on Base UI: the shared frosted surface at rounded-lg, text-xs, 4px off its trigger,
// scale-98 + fade. Wrap the app once in <TooltipProvider>.

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"
import { cn } from "cn"

import { floatingMotionClassName, floatingSurfaceClassName } from "@/shared/ui/popover"

/** Shares open delay across tooltips; mount once near the root. */
function TooltipProvider({ delay = 400, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={delay} {...props} />
}

/** Tooltip root. `disabled` keeps the trigger but never shows the bubble. */
function Tooltip({ ...props }: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

/** Element the tooltip describes; usually `render={<Button />}`. */
function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

/** The tooltip bubble. */
function TooltipContent({
  className,
  align = "center",
  side = "top",
  sideOffset = 4,
  anchor,
  ...props
}: TooltipPrimitive.Popup.Props & {
  align?: TooltipPrimitive.Positioner.Props["align"]
  side?: TooltipPrimitive.Positioner.Props["side"]
  sideOffset?: TooltipPrimitive.Positioner.Props["sideOffset"]
  anchor?: TooltipPrimitive.Positioner.Props["anchor"]
}) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        data-slot="tooltip-positioner"
        align={align}
        anchor={anchor}
        side={side}
        sideOffset={sideOffset}
        className="z-50"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            floatingSurfaceClassName,
            floatingMotionClassName,
            "w-fit max-w-xs rounded-lg px-2 py-1 text-xs text-balance data-instant:duration-0",
            className,
          )}
          {...props}
        />
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}

/**
 * An icon-only control with its name as a tooltip: pass the control (a button with its own
 * `aria-label`) as the only child.
 */
function IconTooltip({
  label,
  side = "top",
  children,
}: {
  label: string
  side?: "top" | "bottom" | "left" | "right"
  children: React.ReactElement
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  )
}

export { IconTooltip, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
