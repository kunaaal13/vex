import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import { cn } from "cn"

import {
  isAdvancedSettingsPath,
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
} from "@/shared/lib/settings-sections"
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
  className: "font-medium text-foreground",
}

/** The sidebar while settings is open: a way back to the app, then the sections in their groups. */
export function SettingsNav({
  backHref,
  rowClassName,
  admin,
}: {
  /** The last page outside settings (path, search and hash), for "Back to app". */
  backHref: string
  rowClassName: string
  /** The owner or an admin: they also see People. */
  admin: boolean
}) {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })

  return (
    <SidebarContent>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Back to app"
              className={cn(rowClassName, "text-foreground")}
              onClick={() => void navigate({ href: backHref })}
            >
              <ArrowLeft aria-hidden="true" />
              <span>Back to app</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      {SETTINGS_GROUPS.map((group) => {
        const sections = SETTINGS_SECTIONS.filter(
          (section) =>
            section.group === group && !section.advancedOnly && (admin || !section.adminOnly),
        )

        if (sections.length === 0) return null

        return (
          <SidebarGroup key={group}>
            <SidebarGroupLabel>{group}</SidebarGroupLabel>
            <SidebarMenu>
              {sections.map(({ to, label, icon: Icon }) => (
                <SidebarMenuItem key={to}>
                  <SidebarMenuButton
                    tooltip={label}
                    className={rowClassName}
                    isActive={to === "/settings/advanced" && isAdvancedSettingsPath(pathname)}
                    render={<Link to={to} activeProps={ACTIVE_ROW} />}
                  >
                    <Icon aria-hidden="true" />
                    <span>{label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        )
      })}
    </SidebarContent>
  )
}
