import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import { cn } from "cn"

import {
  isAdvancedSettingsPath,
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
} from "@/shared/lib/settings-sections"
import { Button } from "@/shared/ui/button"
import { ArrowLeft, PanelLeft } from "@/shared/ui/icons"
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/shared/ui/sidebar"

/** Opens the shared settings sidebar from the phone header. */
export function PhoneSettingsMenu() {
  const { openMobile, setOpenMobile } = useSidebar()

  return (
    <Button
      variant="ghost"
      className="h-11"
      aria-haspopup="dialog"
      aria-expanded={openMobile}
      onClick={() => setOpenMobile(true)}
    >
      <PanelLeft aria-hidden="true" />
      Settings menu
    </Button>
  )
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
  const { setOpenMobile } = useSidebar()
  const currentPath = pathname.replace(/\/$/, "")
  const activePath = isAdvancedSettingsPath(currentPath) ? "/settings/advanced" : currentPath

  return (
    <SidebarContent>
      <nav aria-label="Settings sections">
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip="Back to app"
                className={cn(rowClassName, "text-foreground max-md:min-h-11")}
                onClick={() => {
                  setOpenMobile(false)
                  void navigate({ href: backHref })
                }}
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
                      className={cn(
                        rowClassName,
                        "max-md:min-h-11",
                        activePath === to ? "text-foreground" : null,
                      )}
                      isActive={activePath === to}
                      render={
                        <Link
                          to={to}
                          aria-current={activePath === to ? "page" : undefined}
                          onClick={(event) => {
                            if (
                              !event.metaKey &&
                              !event.ctrlKey &&
                              !event.shiftKey &&
                              !event.altKey
                            )
                              setOpenMobile(false)
                          }}
                        />
                      }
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
      </nav>
    </SidebarContent>
  )
}
