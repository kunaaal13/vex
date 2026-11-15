import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/protocol/hub-socket"
import { cn } from "cn"

import { type BotActivity, BotAvatar } from "@/shared/ui/bot-avatar"
import { Plus } from "@/shared/ui/icons"
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/shared/ui/sidebar"

/** Keep the leading icon anchored while the other children fade under the closing edge. */
export const RAIL =
  "group-data-[collapsible=icon]:h-11! group-data-[collapsible=icon]:w-full! group-data-[collapsible=icon]:p-2! [&>:first-child]:shrink-0 [&>:not(:first-child)]:transition-[opacity,visibility] [&>:not(:first-child)]:duration-150 motion-reduce:[&>:not(:first-child)]:transition-none group-data-[collapsible=icon]:[&>:not(:first-child)]:invisible group-data-[collapsible=icon]:[&>:not(:first-child)]:opacity-0"

/** Link props that mark the current page's row. */
export const ACTIVE_ROW = {
  "data-active": true,
  className: "font-medium text-foreground",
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
          "border border-dashed border-border/70 text-muted-foreground hover:text-foreground [&>svg]:size-3.5 group-data-[collapsible=icon]:pl-3! group-data-[collapsible=icon]:[&>svg]:size-5",
        )}
        render={<Link to={to} />}
      >
        <Plus aria-hidden="true" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
