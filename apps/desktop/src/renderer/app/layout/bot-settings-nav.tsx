import { Link, useRouter } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { cn } from "cn"
import { useEffect } from "react"

import { BOT_SETTINGS_GROUPS, BOT_SETTINGS_SECTIONS } from "@/shared/lib/bot-settings-sections"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { ArrowLeft } from "@/shared/ui/icons"
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/shared/ui/sidebar"

const ACTIVE_ROW = {
  "data-active": true,
  className: "font-medium text-foreground",
}

/**
 * The sidebar while a bot's settings are open: one row with the bot (back to its chat), then its
 * settings sections in their groups (the page keeps its full width for the open one).
 */
export function BotSettingsNav({ bot, rowClassName }: { bot: Bot; rowClassName: string }) {
  const router = useRouter()
  const { openMobile, setOpenMobile } = useSidebar()
  const botId = bot.id

  useEffect(() => {
    if (!openMobile) return undefined

    // The history blocker resolves before the router loads a destination. Keep the drawer
    // open when a user cancels navigation to preserve their place in the menu.
    return router.subscribe("onBeforeNavigate", () => setOpenMobile(false))
  }, [openMobile, router, setOpenMobile])

  return (
    <SidebarContent>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip={`Back to ${bot.name}`}
              className={cn(rowClassName, "gap-2.5 text-foreground max-md:min-h-11")}
              render={
                <Link to="/bots/$botId" params={{ botId }} aria-label={`Back to ${bot.name}`} />
              }
            >
              <ArrowLeft aria-hidden="true" className="text-muted-foreground" />
              <BotAvatar avatar={bot.avatar} size={22} className="shrink-0" />
              <span className="truncate font-medium text-foreground">{bot.name}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      {BOT_SETTINGS_GROUPS.map((group) => (
        <SidebarGroup key={group}>
          <SidebarGroupLabel>{group}</SidebarGroupLabel>
          <SidebarMenu>
            {BOT_SETTINGS_SECTIONS.flatMap(({ group: sectionGroup, to, label, icon: Icon }) =>
              sectionGroup === group
                ? [
                    <SidebarMenuItem key={to}>
                      <SidebarMenuButton
                        tooltip={label}
                        className={cn(rowClassName, "max-md:min-h-11")}
                        render={
                          <Link
                            to={to}
                            params={{ botId }}
                            activeOptions={{ exact: true }}
                            activeProps={ACTIVE_ROW}
                          />
                        }
                      >
                        <Icon aria-hidden="true" />
                        <span>{label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>,
                  ]
                : [],
            )}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </SidebarContent>
  )
}
