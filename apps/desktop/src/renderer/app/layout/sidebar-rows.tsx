import type { Bot } from "@kriyabot/protocol/hub-socket"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"

import { type BotActivity, BotAvatar } from "@/shared/ui/bot-avatar"
import { Plus } from "@/shared/ui/icons"
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/shared/ui/sidebar"

/** In the collapsed rail a row keeps only its first child (face, tile or icon), centred. */
export const RAIL =
  "group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:[&>:not(:first-child)]:hidden"

/** Link props that mark the current page's row. */
export const ACTIVE_ROW = {
  "data-active": true,
  className: "bg-sidebar-selected font-medium text-foreground hover:bg-sidebar-selected",
}

/** A bot face in a sidebar row: row-sized when open, larger in the collapsed rail. */
export function RailFace({
  avatar,
  size,
  activity = "idle",
}: {
  avatar: Bot["avatar"]
  size: number
  activity?: BotActivity
}) {
  const { state } = useSidebar()

  return (
    <BotAvatar
      avatar={avatar}
      size={state === "collapsed" ? 28 : size}
      activity={activity}
      className="shrink-0"
    />
  )
}

/** The dashed "create" row closing a sidebar list (New bot, New room). */
export function NewRow({ to, label }: { to: "/bots/new" | "/rooms/new"; label: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={label}
        className={cn(
          RAIL,
          "border border-dashed border-border/70 text-muted-foreground hover:text-foreground [&>svg]:size-3.5 group-data-[collapsible=icon]:[&>svg]:size-5",
        )}
        render={<Link to={to} />}
      >
        <Plus aria-hidden="true" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
