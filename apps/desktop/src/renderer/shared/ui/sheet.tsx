// Shadcn's sheet on Base UI Dialog: a dialog that slides in from one edge on the sheet curve.
// Transitions, not keyframes, so tapping it closed mid-open reverses from where it is.

import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"
import type * as React from "react"

import { Button } from "@/shared/ui/button"
import { XIcon } from "@/shared/ui/icons"
import { dialogSurfaceClassName } from "@/shared/ui/overlay"

/** Sheet root; controls open state. */
function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

/** Element that opens the sheet. */
function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

/** Element that closes the sheet. */
function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

/** Portal the sheet renders into. */
function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

/** The scrim behind the sheet, fading on the sheet's own timing. */
function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-scrim transition-opacity duration-(--motion-sheet) ease-sheet data-starting-style:opacity-0 data-ending-style:opacity-0",
        className,
      )}
      {...props}
    />
  )
}

/** The edge a sheet is pinned to and slides out of. */
type SheetSide = "top" | "right" | "bottom" | "left"

/** Where each side's panel sits, and the edge it slides out of. */
const SHEET_SIDE = {
  top: "inset-x-0 top-0 h-auto rounded-t-none border-x-0 border-t-0 data-starting-style:-translate-y-full data-ending-style:-translate-y-full",
  right:
    "inset-y-0 right-0 h-full w-3/4 rounded-e-none border-y-0 border-e-0 sm:max-w-sm data-starting-style:translate-x-full data-ending-style:translate-x-full",
  bottom:
    "inset-x-0 bottom-0 h-auto rounded-b-none border-x-0 border-b-0 data-starting-style:translate-y-full data-ending-style:translate-y-full",
  left: "inset-y-0 left-0 h-full w-3/4 rounded-s-none border-y-0 border-s-0 sm:max-w-sm data-starting-style:-translate-x-full data-ending-style:-translate-x-full",
} satisfies Record<SheetSide, string>

/** The sliding panel, on `side`, with an optional close button. */
function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  overlayClassName,
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: SheetSide
  showCloseButton?: boolean
  /** Restyles the backdrop behind this sheet. */
  overlayClassName?: string
}) {
  return (
    <SheetPortal>
      <SheetOverlay className={overlayClassName} />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-side={side}
        className={cn(
          dialogSurfaceClassName,
          // The panel slides rather than fades: opacity stays at 1 so it reads as coming from
          // the edge. The popup takes focus only as a container.
          "fixed z-50 flex flex-col gap-4 bg-clip-padding text-md transition-[translate] duration-(--motion-sheet) ease-sheet outline-none",
          SHEET_SIDE[side],
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton ? (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            render={<Button variant="ghost" className="absolute top-3 right-3" size="icon-sm" />}
          >
            <XIcon aria-hidden="true" />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        ) : null}
      </SheetPrimitive.Popup>
    </SheetPortal>
  )
}

/** Title and description block. */
function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-0.5 p-4", className)}
      {...props}
    />
  )
}

/** Actions row pinned to the bottom. */
function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

/** The sheet's heading. */
function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("font-display text-lg leading-tight font-medium tracking-[-0.01em]", className)}
      {...props}
    />
  )
}

/** Supporting text under the title. */
function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-md text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
}
