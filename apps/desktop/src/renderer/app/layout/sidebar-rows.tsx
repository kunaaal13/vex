import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { cn } from "cn"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Plus } from "@/shared/ui/icons"
import { SidebarMenuButton, SidebarMenuItem } from "@/shared/ui/sidebar"

/** Keep the leading icon anchored while the other children fade under the closing edge. */
export const RAIL =
  "group-data-[collapsible=icon]:h-11! group-data-[collapsible=icon]:w-full! group-data-[collapsible=icon]:p-2! [&>:first-child]:shrink-0 [&>:not(:first-child)]:transition-[opacity,visibility] [&>:not(:first-child)]:duration-150 motion-reduce:[&>:not(:first-child)]:transition-none group-data-[collapsible=icon]:[&>:not(:first-child)]:invisible group-data-[collapsible=icon]:[&>:not(:first-child)]:opacity-0"

/** Compact desktop rows keep a full touch target and use the preset's neutral selection. */
export const NAV_ROW = cn(
  RAIL,
  "h-8 gap-2 rounded-md text-[13px]/4 font-normal text-sidebar-foreground pointer-coarse:min-h-11",
)

/** Link props that mark the current page's row. */
export const ACTIVE_ROW = {
  "data-active": true,
  className: "font-medium text-foreground",
}

/** A bot face keeps its row size, including in a phone sheet opened after desktop collapse. */
export function RailFace({ avatar, size }: { avatar: Bot["avatar"]; size: number }) {
  return <BotAvatar avatar={avatar} size={size} className="shrink-0" />
}

/** The quiet "create" row closing a sidebar list (New bot, New room). */
export function NewRow({ to, label }: { to: "/bots/new" | "/rooms/new"; label: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={label}
        className={cn(
          NAV_ROW,
          "text-muted-foreground hover:text-foreground [&>svg]:mx-0.5 [&>svg]:size-4",
        )}
        render={<Link to={to} />}
      >
        <Plus aria-hidden="true" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
