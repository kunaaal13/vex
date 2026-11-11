import { Link, useNavigate } from "@tanstack/react-router"
import { ChevronsUpDown, LogOut, Monitor, Moon, Settings, Sun, UserPlus } from "lucide-react"
import { useState } from "react"

import { authClient } from "@/shared/auth/auth-client"
import type { SessionUser } from "@/shared/auth/session.functions"
import { useTheme } from "@/shared/hooks/use-theme"
import { type Theme, THEME_NAMES, THEMES } from "@/shared/lib/theme"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/shared/ui/sidebar"

import { InstallAppItem, IosInstallSteps } from "./install-app"

const THEME_ICON: Record<Theme, typeof Sun> = { system: Monitor, light: Sun, dark: Moon }

const isTheme = (value: string): value is Theme => THEMES.some((theme) => theme === value)

/** The signed-in person at the foot of the sidebar: settings, theme, invites and sign out. */
export function UserMenu({ user, className }: { user: SessionUser; className: string }) {
  const navigate = useNavigate()
  const { isMobile } = useSidebar()
  const { theme, setTheme } = useTheme()
  const [installSteps, setInstallSteps] = useState(false)

  const name = user.name.trim() || user.email

  async function signOut() {
    await authClient.signOut()
    await navigate({ to: "/sign-in" })
  }

  return (
    <SidebarMenuItem className="min-w-0 flex-1">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <SidebarMenuButton
              aria-label={`Account menu for ${user.email}`}
              className={className}
            />
          }
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-full bg-brand text-2xs font-semibold text-white uppercase group-data-[collapsible=icon]:size-8"
          >
            {name.slice(0, 1)}
          </span>
          <span className="min-w-0 flex-1 truncate text-md text-foreground/95">{name}</span>
          <ChevronsUpDown className="ml-auto size-3.5 text-muted-foreground" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={isMobile ? "top" : "right"}
          align="end"
          sideOffset={10}
          className="w-64 p-1.5"
        >
          <div className="flex items-center gap-3 px-2 pt-1.5 pb-2.5">
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-b from-[#ff7d3f] to-[#dd4a10] text-sm font-semibold text-white uppercase shadow-sm"
            >
              {name.slice(0, 1)}
            </span>
            <span className="grid min-w-0">
              <span className="truncate text-md font-medium">{name}</span>
              <span className="truncate text-xs text-muted-foreground">{user.email}</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-foreground/4 px-2.5 py-1.5">
            <span className="text-xs text-muted-foreground">Theme</span>
            <SegmentedControl
              aria-label="Theme"
              value={theme}
              onValueChange={(value) => isTheme(value) && setTheme(value)}
              className="h-7"
            >
              {THEMES.map((option) => {
                const Icon = THEME_ICON[option]

                return (
                  <SegmentedControlItem
                    key={option}
                    value={option}
                    aria-label={THEME_NAMES[option]}
                    title={THEME_NAMES[option]}
                    className="px-2"
                  >
                    <Icon aria-hidden="true" />
                  </SegmentedControlItem>
                )
              })}
            </SegmentedControl>
          </div>
          <DropdownMenuSeparator className="my-1.5" />
          <DropdownMenuItem className="h-8 gap-2.5" render={<Link to="/settings" />}>
            <Settings aria-hidden="true" className="text-muted-foreground" />
            Settings
          </DropdownMenuItem>
          {user.role === "owner" || user.role === "admin" ? (
            <DropdownMenuItem className="h-8 gap-2.5" render={<Link to="/settings/people" />}>
              <UserPlus aria-hidden="true" className="text-muted-foreground" />
              Invite and people
            </DropdownMenuItem>
          ) : null}
          <InstallAppItem onShowSteps={() => setInstallSteps(true)} />
          <DropdownMenuSeparator className="my-1.5" />
          <DropdownMenuItem
            className="h-8 gap-2.5 text-muted-foreground data-highlighted:text-destructive data-highlighted:[&_svg]:text-destructive"
            onSelect={() => void signOut()}
          >
            <LogOut aria-hidden="true" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <IosInstallSteps open={installSteps} onClose={() => setInstallSteps(false)} />
    </SidebarMenuItem>
  )
}
