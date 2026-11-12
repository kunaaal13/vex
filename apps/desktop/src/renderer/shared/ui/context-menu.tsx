// shadcn's context menu on Base UI ContextMenu, after Synara's menu
// (synara apps/web/src/components/ui/menu.tsx). Base UI's context menu shares Menu's parts, so
// the items, groups and submenus come from the dropdown menu and only the root, trigger and
// popup differ: the popup opens at the pointer.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu"
import type { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { cn } from "cn"

import {
  DropdownMenuCheckboxItem,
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
  MenuPopup,
} from "@/shared/ui/dropdown-menu"

/** Context menu root; opens on right-click or long-press of its trigger. */
function ContextMenu({ ...props }: ContextMenuPrimitive.Root.Props) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />
}

/** Area that opens the menu; pass `render` to use another element. */
function ContextMenuTrigger({ className, ...props }: ContextMenuPrimitive.Trigger.Props) {
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      className={cn("select-none", className)}
      {...props}
    />
  )
}

/** The floating list, placed at the pointer. */
function ContextMenuContent({
  className,
  ...props
}: MenuPrimitive.Popup.Props & {
  side?: MenuPrimitive.Positioner.Props["side"]
}) {
  return (
    <MenuPopup data-slot="context-menu-content" className={cn("min-w-36", className)} {...props} />
  )
}

/** One action; `variant="destructive"` tints it red. */
const ContextMenuItem = DropdownMenuItem

/** An item with a check that toggles. */
const ContextMenuCheckboxItem = DropdownMenuCheckboxItem

/** One choice in a radio group. */
const ContextMenuRadioItem = DropdownMenuRadioItem

/** Muted heading text inside the menu. */
const ContextMenuLabel = DropdownMenuLabel

/** Hairline between groups. */
const ContextMenuSeparator = DropdownMenuSeparator

/** Keyboard shortcut hint at the end of an item. */
const ContextMenuShortcut = DropdownMenuShortcut

/** Groups related items. */
const ContextMenuGroup = DropdownMenuGroup

/** Portal the menu renders into. */
const ContextMenuPortal = DropdownMenuPortal

/** Submenu root. */
const ContextMenuSub = DropdownMenuSub

/** The submenu's floating list. */
const ContextMenuSubContent = DropdownMenuSubContent

/** Item that opens a submenu. */
const ContextMenuSubTrigger = DropdownMenuSubTrigger

/** A set of mutually exclusive radio items. */
const ContextMenuRadioGroup = DropdownMenuRadioGroup

export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuPortal,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
}
