// Tooltip on Base UI: the shared floating surface and motion, text-xs, 4px off its trigger.
// Wrap the app once in <TooltipProvider>. Base UI tooltips are visual only (no describedby, no
// touch), so a tooltip never holds the only copy of anything: see IconTooltip.

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"
import { cn } from "cn"
import { useId } from "react"

import { overlayMotionClassName, overlaySurfaceClassName } from "@/shared/ui/overlay"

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
            overlaySurfaceClassName,
            overlayMotionClassName,
            "w-fit max-w-xs px-2 py-1 text-xs text-pretty data-instant:transition-none",
            className,
          )}
          {...props}
        />
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}

/**
 * An icon-only control with its name as a tooltip. The label is also the control's accessible
 * name (a child's own `aria-label` wins), and `description` adds extra words that reach screen
 * readers through `aria-describedby` as well as showing in the bubble, so nothing lives only in
 * the tooltip.
 */
function IconTooltip({
  label,
  description,
  side = "top",
  children,
}: {
  label: string
  /** More than the name: shown under it, and read as the control's description. */
  description?: string | undefined
  side?: "top" | "bottom" | "left" | "right"
  children: React.ReactElement
}) {
  const descriptionId = useId()

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={children}
          aria-label={label}
          aria-describedby={description ? descriptionId : undefined}
        />
        <TooltipContent side={side}>
          {label}
          {description ? <span className="block text-muted-foreground">{description}</span> : null}
        </TooltipContent>
      </Tooltip>
      {description ? (
        <span id={descriptionId} hidden>
          {description}
        </span>
      ) : null}
    </>
  )
}

export { IconTooltip, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
