// shadcn's dropdown menu on Base UI Menu, after Synara's menu
// (synara apps/web/src/components/ui/menu.tsx): Portal > Positioner > Popup, items highlighted
// through `data-highlighted`, submenus as SubmenuRoot + SubmenuTrigger. Kriyabot keeps the
// DropdownMenu* names and Radix's `onSelect` on items so call sites stay the same.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { cn } from "cn"
import { CheckIcon, ChevronRightIcon } from "lucide-react"
import type * as React from "react"

/** Popup shell shared by dropdown, sub and context menus: Synara's frosted menu surface. */
const menuPopupClassName =
  "max-h-(--available-height) origin-(--transform-origin) overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-border bg-popover/85 p-1 text-popover-foreground shadow-xl backdrop-blur-2xl backdrop-saturate-150 outline-none duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-closed:overflow-hidden data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"

/** Row shared by plain, checkbox and radio items and sub-triggers. */
const menuRowClassName =
  "relative flex cursor-default items-center gap-2 rounded-[0.625rem] px-2 py-1.5 text-md outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-64 data-inset:pl-7 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-3.5"

/** Menu root; controls open state. */
function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

/** Portal the menu renders into. */
function DropdownMenuPortal({ ...props }: MenuPrimitive.Portal.Props) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

/** Element that opens the menu; pass `render` to use a Button. */
function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

/** Placement props the Positioner takes, passed through from the popup wrappers. */
type MenuPlacement = {
  align?: MenuPrimitive.Positioner.Props["align"]
  alignOffset?: MenuPrimitive.Positioner.Props["alignOffset"]
  side?: MenuPrimitive.Positioner.Props["side"]
  sideOffset?: MenuPrimitive.Positioner.Props["sideOffset"]
}

/** Portal, Positioner and Popup in one; shared by every menu surface. */
function MenuPopup({
  className,
  align,
  alignOffset,
  side,
  sideOffset,
  ...props
}: MenuPrimitive.Popup.Props & MenuPlacement) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <MenuPrimitive.Popup className={cn(menuPopupClassName, className)} {...props} />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

/** The floating list, as wide as its trigger unless `className` sets a width. */
function DropdownMenuContent({
  className,
  align = "start",
  sideOffset = 4,
  ...props
}: MenuPrimitive.Popup.Props & MenuPlacement) {
  return (
    <MenuPopup
      data-slot="dropdown-menu-content"
      align={align}
      sideOffset={sideOffset}
      className={cn("w-(--anchor-width) min-w-32", className)}
      {...props}
    />
  )
}

/** Groups related items. */
function DropdownMenuGroup({ ...props }: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
}

/** Item props with Radix's `onSelect`, run after the item's own click. */
type MenuItemProps = Omit<MenuPrimitive.Item.Props, "onSelect"> & {
  inset?: boolean
  variant?: "default" | "destructive"
  /** Runs when the item is chosen by pointer or keyboard. */
  onSelect?: () => void
}

/** One action. `render` turns it into a link; `variant="destructive"` tints it red. */
function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  onSelect,
  onClick,
  ...props
}: MenuItemProps) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset || undefined}
      data-variant={variant}
      onClick={(event) => {
        onClick?.(event)
        onSelect?.()
      }}
      className={cn(
        menuRowClassName,
        "group/dropdown-menu-item data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:bg-destructive/10 data-[variant=destructive]:data-highlighted:text-destructive dark:data-[variant=destructive]:data-highlighted:bg-destructive/20 data-[variant=destructive]:*:[svg]:text-destructive",
        className,
      )}
      {...props}
    />
  )
}

/** An item with a check that toggles. Closes the menu on choose, like Radix did. */
function DropdownMenuCheckboxItem({
  className,
  children,
  inset,
  closeOnClick = true,
  ...props
}: MenuPrimitive.CheckboxItem.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset || undefined}
      closeOnClick={closeOnClick}
      className={cn(menuRowClassName, "pr-8", className)}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <MenuPrimitive.CheckboxItemIndicator>
          <CheckIcon aria-hidden="true" />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  )
}

/** A set of mutually exclusive radio items. */
function DropdownMenuRadioGroup({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
}

/** One choice in a radio group, checked when it matches the group's value. */
function DropdownMenuRadioItem({
  className,
  children,
  inset,
  closeOnClick = true,
  ...props
}: MenuPrimitive.RadioItem.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-inset={inset || undefined}
      closeOnClick={closeOnClick}
      className={cn(menuRowClassName, "pr-8", className)}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon aria-hidden="true" />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  )
}

/** Muted heading text inside the menu. */
function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<"div"> & {
  inset?: boolean
}) {
  return (
    <div
      data-slot="dropdown-menu-label"
      data-inset={inset || undefined}
      className={cn(
        "px-1.5 py-1 text-xs font-medium text-muted-foreground data-inset:pl-7",
        className,
      )}
      {...props}
    />
  )
}

/** Hairline between groups. */
function DropdownMenuSeparator({ className, ...props }: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

/** Keyboard shortcut hint at the end of an item. */
function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-data-highlighted/dropdown-menu-item:text-accent-foreground",
        className,
      )}
      {...props}
    />
  )
}

/** Submenu root; wraps a sub-trigger and its content. */
function DropdownMenuSub({ ...props }: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />
}

/** Item that opens a submenu, with a trailing chevron. */
function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset || undefined}
      className={cn(
        menuRowClassName,
        "data-popup-open:bg-accent data-popup-open:text-accent-foreground",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon aria-hidden="true" className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  )
}

/** The submenu's floating list, beside its trigger. */
function DropdownMenuSubContent({
  className,
  align = "start",
  alignOffset = -5,
  side = "inline-end",
  sideOffset = 0,
  ...props
}: MenuPrimitive.Popup.Props & MenuPlacement) {
  return (
    <MenuPopup
      data-slot="dropdown-menu-sub-content"
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      className={cn("min-w-[96px] shadow-lg", className)}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  menuPopupClassName,
  MenuPopup,
  menuRowClassName,
  type MenuItemProps,
}
