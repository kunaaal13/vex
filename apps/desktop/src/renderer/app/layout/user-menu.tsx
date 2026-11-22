import { Link, useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { toast } from "sonner"

import { AccountNameForm, greetingName } from "@/features/account-name"
import { signOut } from "@/shared/auth/auth-client"
import type { SessionUser } from "@/shared/auth/session"
import { useTheme } from "@/shared/hooks/use-theme"
import { type Theme, THEME_NAMES, THEMES } from "@/shared/lib/theme"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import {
  ChevronsUpDown,
  LogOut,
  Monitor,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  Pencil,
  UserPlus,
} from "@/shared/ui/icons"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/shared/ui/sidebar"

const THEME_ICON: Record<Theme, typeof Sun> = { system: Monitor, light: Sun, dark: Moon }

const isTheme = (value: string): value is Theme => THEMES.some((theme) => theme === value)

/** The signed-in person at the foot of the sidebar: settings, theme, invites and sign out. */
export function UserMenu({ user, className }: { user: SessionUser; className: string }) {
  const navigate = useNavigate()
  const { isMobile } = useSidebar()
  const { theme, setTheme } = useTheme()
  const [nameOpen, setNameOpen] = useState(false)

  const profileName = greetingName(user.name)
  const name = profileName || "Account"

  async function onSignOut() {
    const result = await signOut()

    // A request that never reached Vex leaves the device signed in, so say so and stay put.
    if (result.error) {
      toast.error(result.error.message)

      return
    }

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
            className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-2xs font-medium text-primary-foreground uppercase group-data-[collapsible=icon]:size-8"
          >
            {name.slice(0, 1)}
          </span>
          <span className="min-w-0 truncate text-foreground">{name}</span>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={isMobile ? "top" : "right"}
          align="end"
          sideOffset={10}
          className="w-64 overscroll-contain rounded-xl p-1.5 shadow-none"
        >
          <div className="flex items-center gap-3 px-2 pt-1.5 pb-2.5">
            <span
              aria-hidden="true"
              className="grid size-8 shrink-0 place-items-center rounded-full bg-hover text-md font-medium text-foreground uppercase"
            >
              {name.slice(0, 1)}
            </span>
            <span className="grid min-w-0">
              <span className="truncate text-md font-medium">{name}</span>
              <span className="truncate text-xs text-muted-foreground">{user.email}</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-hover px-2.5 py-1.5">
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
          {user.onboarding !== "complete" && user.onboarding !== "skipped" ? (
            <DropdownMenuItem className="h-8 gap-2.5" render={<Link to="/onboarding" />}>
              <Monitor aria-hidden="true" className="text-muted-foreground" />
              {user.onboarding === "later" ? "Continue setup" : "Set up Vex"}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem className="h-8 gap-2.5" onSelect={() => setNameOpen(true)}>
            <Pencil aria-hidden="true" className="text-muted-foreground" />
            Edit name
          </DropdownMenuItem>
          <DropdownMenuItem className="h-8 gap-2.5" render={<Link to="/settings" />}>
            <Settings aria-hidden="true" className="text-muted-foreground" />
            Settings
          </DropdownMenuItem>
          <DropdownMenuItem className="h-8 gap-2.5" render={<Link to="/settings/security" />}>
            <ShieldCheck aria-hidden="true" className="text-muted-foreground" />
            Account security
          </DropdownMenuItem>
          {user.role === "owner" || user.role === "admin" ? (
            <DropdownMenuItem className="h-8 gap-2.5" render={<Link to="/settings/people" />}>
              <UserPlus aria-hidden="true" className="text-muted-foreground" />
              Invite and people
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator className="my-1.5" />
          <DropdownMenuItem
            className="h-8 gap-2.5 text-muted-foreground data-highlighted:text-destructive data-highlighted:[&_svg]:text-destructive"
            onSelect={() => void onSignOut()}
          >
            <LogOut aria-hidden="true" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={nameOpen} onOpenChange={setNameOpen}>
        <DialogContent className="overscroll-contain rounded-xl shadow-none sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-xl tracking-normal">Edit name</DialogTitle>
          </DialogHeader>
          <AccountNameForm initialName={profileName} onSaved={() => setNameOpen(false)} />
        </DialogContent>
      </Dialog>
    </SidebarMenuItem>
  )
}
