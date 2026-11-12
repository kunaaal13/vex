import { Link } from "@tanstack/react-router"
import { ArrowLeft } from "lucide-react"

import { SETTINGS_SECTIONS } from "@/pages/settings"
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

/** The sidebar while settings is open: a way back to the app and the settings sections. */
export function SettingsNav({
  rowClassName,
  admin,
}: {
  rowClassName: string
  /** The owner or an admin: they also see People. */
  admin: boolean
}) {
  return (
    <SidebarContent>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Back to app"
              className={rowClassName}
              render={<Link to="/inbox" />}
            >
              <ArrowLeft aria-hidden="true" />
              <span>Back to app</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>Settings</SidebarGroupLabel>
        <SidebarMenu>
          {SETTINGS_SECTIONS.filter((section) => admin || !section.adminOnly).map(
            ({ to, label, icon: Icon }) => (
              <SidebarMenuItem key={to}>
                <SidebarMenuButton
                  tooltip={label}
                  className={rowClassName}
                  render={<Link to={to} activeProps={ACTIVE_ROW} />}
                >
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ),
          )}
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
  )
}
