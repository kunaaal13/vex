// Synara's select (synara apps/web/src/components/ui/select.tsx) on Base UI Select:
// opaque control-fill trigger with an accent focus ring, frosted popup (rounded-lg in settings,
// rounded-2xl elsewhere), and compact rounded option rows that highlight with the hover fill.
// Kriyabot keeps string values and Radix's `onValueChange(value: string)`.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { Select as SelectPrimitive } from "@base-ui/react/select"
import { isString } from "@kriyabot/shared/guards"
import { cn } from "cn"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"

import { floatingSurfaceClassName } from "@/shared/ui/popover"

/**
 * Select root over string values. `SelectValue` shows the raw value unless `items` maps values
 * to labels or the value element gets a render function.
 */
function Select({
  onValueChange,
  ...props
}: Omit<SelectPrimitive.Root.Props<string>, "onValueChange"> & {
  onValueChange?: (value: string) => void
}) {
  return (
    <SelectPrimitive.Root
      data-slot="select"
      onValueChange={(value) => {
        if (isString(value)) onValueChange?.(value)
      }}
      {...props}
    />
  )
}

/** A labelled group of options. */
function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return <SelectPrimitive.Group data-slot="select-group" className={cn(className)} {...props} />
}

/** The chosen option inside the trigger. */
function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("data-placeholder:text-muted-foreground", className)}
      {...props}
    />
  )
}

/** Button that opens the list. `variant="ghost"` drops the border for toolbars. */
function SelectTrigger({
  className,
  size = "default",
  variant = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default"
  variant?: "default" | "ghost"
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      data-variant={variant}
      className={cn(
        "relative inline-flex w-fit cursor-pointer items-center justify-between gap-2 rounded-md border text-left text-md whitespace-nowrap transition-[color,background-color] outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-64 data-placeholder:text-muted-foreground data-[size=default]:min-h-9 data-[size=default]:px-[calc(--spacing(3)-1px)] data-[size=sm]:min-h-8 data-[size=sm]:gap-1.5 data-[size=sm]:px-[calc(--spacing(2.5)-1px)] sm:data-[size=default]:min-h-8 sm:data-[size=sm]:min-h-7 data-[variant=default]:min-w-36 data-[variant=default]:border-border data-[variant=default]:bg-control data-[variant=default]:text-foreground data-[variant=default]:ring-ring/16 data-[variant=default]:focus-visible:border-ring data-[variant=default]:focus-visible:ring-2 data-[variant=ghost]:border-transparent data-[variant=ghost]:text-text-secondary data-[variant=ghost]:hover:bg-hover data-[variant=ghost]:hover:text-foreground data-[variant=ghost]:focus-visible:ring-1 data-[variant=ghost]:focus-visible:ring-ring/60 aria-invalid:border-destructive/30 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        data-slot="select-icon"
        render={<ChevronDownIcon aria-hidden="true" className="-me-1 size-4 opacity-80" />}
      />
    </SelectPrimitive.Trigger>
  )
}

/**
 * The floating option list. `position="item-aligned"` (the default) lays the chosen option over
 * the trigger; `"popper"` drops the list below it.
 */
function SelectContent({
  className,
  children,
  position = "item-aligned",
  align = "center",
  side = "bottom",
  sideOffset = 4,
  ...props
}: SelectPrimitive.Popup.Props & {
  position?: "item-aligned" | "popper"
  align?: SelectPrimitive.Positioner.Props["align"]
  side?: SelectPrimitive.Positioner.Props["side"]
  sideOffset?: SelectPrimitive.Positioner.Props["sideOffset"]
}) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        data-slot="select-positioner"
        alignItemWithTrigger={position === "item-aligned"}
        align={align}
        side={side}
        sideOffset={sideOffset}
        className="z-50 select-none"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          className={cn(
            floatingSurfaceClassName,
            "relative max-h-[min(var(--available-height),28rem)] min-w-(--anchor-width) origin-(--transform-origin) overflow-hidden rounded-2xl transition-[scale,opacity] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0 data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] data-[side=none]:data-ending-style:transition-none data-[side=none]:data-starting-style:scale-100 data-[side=none]:data-starting-style:opacity-100",
            className,
          )}
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List
            data-slot="select-list"
            className="max-h-[min(var(--available-height),28rem)] min-w-36 overflow-y-auto p-1"
          >
            {children}
          </SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

/** Muted heading for a group of options. */
function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn("px-2 py-1.5 text-2xs font-medium text-muted-foreground", className)}
      {...props}
    />
  )
}

/** One option, with a check on the selected one. */
function SelectItem({ className, children, ...props }: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex min-h-6.5 w-full cursor-default items-center gap-2 rounded-[0.625rem] py-0.5 ps-2 pe-8 text-md text-foreground outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-64 data-highlighted:bg-hover [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <span className="pointer-events-none absolute end-2 flex size-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon aria-hidden="true" className="pointer-events-none" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

/** Hairline between groups. */
function SelectSeparator({ className, ...props }: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none mx-2 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

/** Scroll affordance at the top of a long list. */
function SelectScrollUpButton({ className, ...props }: SelectPrimitive.ScrollUpArrow.Props) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "top-0 z-10 flex h-6 w-full cursor-default items-center justify-center [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon aria-hidden="true" />
    </SelectPrimitive.ScrollUpArrow>
  )
}

/** Scroll affordance at the bottom of a long list. */
function SelectScrollDownButton({ className, ...props }: SelectPrimitive.ScrollDownArrow.Props) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "bottom-0 z-10 flex h-6 w-full cursor-default items-center justify-center [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon aria-hidden="true" />
    </SelectPrimitive.ScrollDownArrow>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
