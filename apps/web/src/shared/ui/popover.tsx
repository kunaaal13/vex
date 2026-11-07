// Synara's popover (synara apps/web/src/components/ui/popover.tsx) on Base UI Popover.
// Floating surfaces share one frosted material (composerPickerStyles.ts
// APP_TRANSLUCENT_POPUP_SURFACE_CLASS_NAME): a thin popover fill over a 2xl backdrop blur,
// 1px border, rounded-2xl, shadow-xl, and a scale-98 + fade entry.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { cn } from "cn"
import type * as React from "react"

/** Shared frosted shell for popovers, menus, selects and tooltips. */
const floatingSurfaceClassName =
  "border border-border bg-overlay-surface text-popover-foreground shadow-xl backdrop-blur-2xl backdrop-saturate-150"

/** Scale-98 + fade on open and close, driven by Base UI's starting and ending styles. */
const floatingMotionClassName =
  "origin-(--transform-origin) transition-[scale,opacity] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0"

/** Popover root; controls open state. */
function Popover({ ...props }: PopoverPrimitive.Root.Props) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

/** Element that toggles the popover; pass `render` to use a Button. */
function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

/** Element that closes the popover. */
function PopoverClose({ ...props }: PopoverPrimitive.Close.Props) {
  return <PopoverPrimitive.Close data-slot="popover-close" {...props} />
}

/** The floating panel, positioned against its trigger (or `anchor`). */
function PopoverContent({
  className,
  align = "center",
  side = "bottom",
  sideOffset = 4,
  alignOffset = 0,
  anchor,
  ...props
}: PopoverPrimitive.Popup.Props & {
  align?: PopoverPrimitive.Positioner.Props["align"]
  side?: PopoverPrimitive.Positioner.Props["side"]
  sideOffset?: PopoverPrimitive.Positioner.Props["sideOffset"]
  alignOffset?: PopoverPrimitive.Positioner.Props["alignOffset"]
  anchor?: PopoverPrimitive.Positioner.Props["anchor"]
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        data-slot="popover-positioner"
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        side={side}
        sideOffset={sideOffset}
        className="z-50"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            floatingSurfaceClassName,
            floatingMotionClassName,
            "flex w-72 max-w-(--available-width) flex-col gap-2.5 rounded-2xl p-4 text-md outline-hidden",
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  )
}

/** Title and description block. */
function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="popover-header" className={cn("flex flex-col gap-1", className)} {...props} />
  )
}

/** The popover's heading. */
function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return (
    <PopoverPrimitive.Title
      data-slot="popover-title"
      className={cn("text-sm leading-none font-semibold", className)}
      {...props}
    />
  )
}

/** Supporting text under the title. */
function PopoverDescription({ className, ...props }: PopoverPrimitive.Description.Props) {
  return (
    <PopoverPrimitive.Description
      data-slot="popover-description"
      className={cn("text-md leading-snug text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  floatingMotionClassName,
  floatingSurfaceClassName,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
}
