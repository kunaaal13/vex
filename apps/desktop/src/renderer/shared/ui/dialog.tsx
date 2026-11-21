// Dialog on Base UI Dialog: the shared modal surface and motion over the one scrim.

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"
import type * as React from "react"

import { Button } from "@/shared/ui/button"
import { XIcon } from "@/shared/ui/icons"
import {
  dialogMotionClassName,
  dialogSurfaceClassName,
  instantMotionClassName,
  instantScrimClassName,
  scrimClassName,
} from "@/shared/ui/overlay"

/** Dialog root; controls open state. */
function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

/** Element that opens the dialog. */
function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

/** Portal the dialog renders into. */
function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

/** Element that closes the dialog. */
function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

/** The scrim behind the dialog. `instant` shows it at once for a keyboard-summoned dialog. */
function DialogOverlay({
  className,
  instant = false,
  ...props
}: DialogPrimitive.Backdrop.Props & { instant?: boolean }) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(scrimClassName, instant ? instantScrimClassName : null, className)}
      {...props}
    />
  )
}

/**
 * The dialog card, centred, with an optional close button in the corner. `instant` opens it in
 * the same frame for a dialog summoned from the keyboard (⌘K, ⌘J); it still fades out on close.
 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  instant = false,
  overlayClassName,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  /** Opens with no motion: for dialogs opened from a keyboard shortcut. */
  instant?: boolean
  /** Restyles the scrim behind this dialog. */
  overlayClassName?: string
}) {
  return (
    <DialogPortal>
      <DialogOverlay instant={instant} className={overlayClassName} />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        data-instant={instant || undefined}
        className={cn(
          dialogSurfaceClassName,
          dialogMotionClassName,
          // The popup takes focus only as a container; its controls carry their own rings.
          "fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto p-5 text-md outline-none sm:max-w-lg",
          instant ? instantMotionClassName : null,
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton ? (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={<Button variant="ghost" size="icon-sm" className="absolute end-2 top-2" />}
          >
            <XIcon aria-hidden="true" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

/** Title and description block. */
function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1.5 pe-6", className)}
      {...props}
    />
  )
}

/** Actions row. Footers stay flat: no tinted band, no divider. */
function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end [&_[data-slot=button]:not([class*='rounded-full'])]:rounded-md",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton ? (
        <DialogPrimitive.Close render={<Button variant="outline" />}>Close</DialogPrimitive.Close>
      ) : null}
    </div>
  )
}

/** The dialog's heading. */
function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-display text-lg leading-tight font-medium tracking-[-0.01em]", className)}
      {...props}
    />
  )
}

/** Supporting text under the title. */
function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-md leading-snug text-muted-foreground *:[a]:text-link *:[a]:underline-offset-3 *:[a]:hover:underline",
        className,
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
