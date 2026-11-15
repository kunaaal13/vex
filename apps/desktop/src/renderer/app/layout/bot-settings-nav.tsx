import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/protocol/hub-socket"
import { cn } from "cn"

import { BOT_SETTINGS_GROUPS, BOT_SETTINGS_SECTIONS } from "@/pages/bot-settings"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { ArrowLeft } from "@/shared/ui/icons"
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/shared/ui/sidebar"

const ACTIVE_ROW = {
  "data-active": true,
  className: "bg-sidebar-selected font-medium text-foreground hover:bg-sidebar-selected",
}

/**
 * The sidebar while a bot's settings are open: one row with the bot (back to its chat), then its
 * settings sections in their groups (the page keeps its full width for the open one).
 */
export function BotSettingsNav({ bot, rowClassName }: { bot: Bot; rowClassName: string }) {
  const botId = bot.id

  return (
    <SidebarContent>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip={`Back to ${bot.name}`}
              className={cn(rowClassName, "gap-2.5 text-foreground")}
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
                        className={rowClassName}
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
