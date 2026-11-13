import type { Bot } from "@kriyabot/protocol/hub-socket"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { useSidebar } from "@/shared/ui/sidebar"

/** In the collapsed rail a row keeps only its first child (face, tile or icon), centred. */
export const RAIL =
  "group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:[&>:not(:first-child)]:hidden"

/** Link props that mark the current page's row. */
export const ACTIVE_ROW = {
  "data-active": true,
  className: "bg-sidebar-selected font-medium text-foreground hover:bg-sidebar-selected",
}

/** A bot face in a sidebar row: row-sized when open, larger in the collapsed rail. */
export function RailFace({ avatar, size }: { avatar: Bot["avatar"]; size: number }) {
  const { state } = useSidebar()

  return <BotAvatar avatar={avatar} size={state === "collapsed" ? 28 : size} className="shrink-0" />
}
