// An icon-only button that cannot ship without a name: `label` is required, names the control for
// assistive technology, and shows as its tooltip. Radius, size, focus ring and the 44px
// coarse-pointer hit area come from Button, so hand-built `grid size-7 place-items-center` icon
// buttons have one place to go.

import { cn } from "cn"
import type * as React from "react"

import { Button } from "@/shared/ui/button"
import { IconTooltip } from "@/shared/ui/tooltip"

/** The icon-button sizes: 24, 28, 32 and 36px on desktop, each 44px under a coarse pointer. */
type IconButtonSize = "xs" | "sm" | "md" | "lg"

/** Which Button size each icon-button size spends. */
const ICON_BUTTON_SIZE = {
  xs: "icon-xs",
  sm: "icon-sm",
  md: "icon",
  lg: "icon-lg",
} satisfies Record<IconButtonSize, React.ComponentProps<typeof Button>["size"]>

/** Props for `IconButton`: a Button minus its own size and name, plus the required label. */
type IconButtonProps = Omit<React.ComponentProps<typeof Button>, "size" | "aria-label"> & {
  /** The accessible name and the tooltip; a verb phrase ("Close", "Copy link"). */
  label: string
  /** Extra words beyond the name, shown under it and read as the description. */
  description?: string | undefined
  size?: IconButtonSize
  /** Where the tooltip opens. */
  side?: "top" | "bottom" | "left" | "right"
  /** The icon; it is hidden from assistive technology, since `label` names the control. */
  children: React.ReactNode
}

/** A ghost icon-only button with a required accessible name, tooltip and touch-sized target. */
function IconButton({
  label,
  description,
  size = "sm",
  side = "top",
  variant = "ghost",
  className,
  children,
  ...props
}: IconButtonProps) {
  return (
    <IconTooltip label={label} description={description} side={side}>
      <Button
        data-slot="icon-button"
        variant={variant}
        size={ICON_BUTTON_SIZE[size]}
        aria-label={label}
        className={cn("rounded-md", className)}
        {...props}
      >
        <span aria-hidden="true" className="contents">
          {children}
        </span>
      </Button>
    </IconTooltip>
  )
}

export { IconButton, type IconButtonProps, type IconButtonSize }
