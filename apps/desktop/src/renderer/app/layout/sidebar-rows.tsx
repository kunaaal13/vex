import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { cn } from "cn"
import type { ReactElement, ReactNode } from "react"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/shared/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu"
import { MoreHorizontal, Plus } from "@/shared/ui/icons"
import {
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/shared/ui/sidebar"
import { IconTooltip } from "@/shared/ui/tooltip"

/** Keep the leading icon anchored while the other children fade under the closing edge. */
export const RAIL =
  "group-data-[collapsible=icon]:h-11! group-data-[collapsible=icon]:w-full! group-data-[collapsible=icon]:p-2! [&>:first-child]:shrink-0 [&>:not(:first-child)]:transition-[opacity,visibility] [&>:not(:first-child)]:duration-(--motion-hover) motion-reduce:[&>:not(:first-child)]:transition-none group-data-[collapsible=icon]:[&>:not(:first-child)]:invisible group-data-[collapsible=icon]:[&>:not(:first-child)]:opacity-0"

/** Link props that mark the current page's row. */
export const ACTIVE_ROW = {
  "data-active": true,
  className: "font-medium text-foreground",
}

/** A bot face in a sidebar row: row-sized when open, larger in the collapsed rail. */
export function RailFace({ avatar, size }: { avatar: Bot["avatar"]; size: number }) {
  const { state } = useSidebar()

  return <BotAvatar avatar={avatar} size={state === "collapsed" ? 28 : size} className="shrink-0" />
}

/** The dashed "create" row closing a sidebar list (New bot, New room). */
export function NewRow({ to, label }: { to: "/bots/new" | "/rooms/new"; label: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={label}
        className={cn(
          RAIL,
          "h-10 border border-dashed border-border pl-1.75 text-muted-foreground hover:text-foreground group-data-[collapsible=icon]:pl-2.75! [&>svg]:mx-1.5 [&>svg]:size-3.5 group-data-[collapsible=icon]:[&>svg]:mx-0 group-data-[collapsible=icon]:[&>svg]:size-5",
        )}
        render={<Link to={to} />}
      >
        <Plus aria-hidden="true" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

/**
 * A sidebar row and its actions. Right-click or long-press opens them at the pointer; a ⋯ button
 * at the row's end opens the same items for keyboard and touch. The button shows on hover and
 * focus, and always under a coarse pointer, so no action hides behind a right-click.
 */
export function MenuRow({
  name,
  row,
  items,
  menuClassName,
  children,
}: {
  /** The row's name, for the ⋯ button ("More for Ada"). */
  name: string
  /** The row element: a `SidebarMenuButton` rendering its link. */
  row: ReactElement
  /** The menu's items; both menus render the same list. */
  items: ReactNode
  /** The menus' width (`w-52`). */
  menuClassName?: string
  /** The row's content. */
  children: ReactNode
}) {
  const label = `More for ${name}`

  return (
    <SidebarMenuItem>
      <ContextMenu>
        <ContextMenuTrigger render={row}>{children}</ContextMenuTrigger>
        <ContextMenuContent className={menuClassName}>{items}</ContextMenuContent>
      </ContextMenu>
      <DropdownMenu>
        <IconTooltip label={label}>
          <DropdownMenuTrigger
            render={
              <SidebarMenuAction
                showOnHover
                aria-label={label}
                className="peer-data-[size=default]/menu-button:top-2.5 data-popup-open:bg-sidebar-accent data-popup-open:opacity-100"
              />
            }
          >
            <MoreHorizontal aria-hidden="true" />
          </DropdownMenuTrigger>
        </IconTooltip>
        <DropdownMenuContent side="right" className={menuClassName}>
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  )
}
