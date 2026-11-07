import { Outlet } from "@tanstack/react-router"
import {
  Bell,
  BookOpen,
  Brain,
  Cpu,
  KeyRound,
  Laptop,
  type LucideIcon,
  Palette,
  Plug,
  UserPlus,
  Users,
} from "lucide-react"
import type { ReactNode } from "react"

import { AskKartaButton } from "@/shared/ui/ask-karta"

/** One settings section: its route, nav label and icon. */
export interface SettingsSection {
  to:
    | "/settings/engines"
    | "/settings/runners"
    | "/settings/api-keys"
    | "/settings/mcp"
    | "/settings/skills"
    | "/settings/memory"
    | "/settings/notifications"
    | "/settings/appearance"
    | "/settings/invite"
    | "/settings/people"
  label: string
  icon: LucideIcon
  /** Shown only to the owner and admins. */
  adminOnly?: boolean
}

/** The settings sections, in nav order. The app sidebar lists them while settings is open. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { to: "/settings/engines", label: "Engines", icon: Cpu },
  { to: "/settings/runners", label: "Runners", icon: Laptop },
  { to: "/settings/api-keys", label: "API keys", icon: KeyRound },
  { to: "/settings/mcp", label: "MCP servers", icon: Plug },
  { to: "/settings/skills", label: "Skills", icon: BookOpen },
  { to: "/settings/memory", label: "Memory", icon: Brain },
  { to: "/settings/notifications", label: "Notifications", icon: Bell },
  { to: "/settings/appearance", label: "Appearance", icon: Palette },
  { to: "/settings/invite", label: "Invite", icon: UserPlus },
  { to: "/settings/people", label: "People", icon: Users, adminOnly: true },
]

/** Settings frame: the open section, centred. The app sidebar shows the section list. */
export function SettingsLayout() {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl p-4 sm:p-8">
        <Outlet />
      </div>
    </div>
  )
}

/** The title block every settings section opens with. */
export function SettingsHeader({
  title,
  description,
  action,
  karta,
}: {
  title: string
  description: ReactNode
  action?: ReactNode
  /** What "Ask Karta" asks about this page; no button without it. */
  karta?: string
}) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="grid min-w-0 flex-1 gap-1">
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="max-w-prose text-md text-muted-foreground">{description}</p>
      </div>
      {action || karta ? (
        <div className="flex shrink-0 gap-2">
          {karta ? <AskKartaButton prompt={karta} /> : null}
          {action}
        </div>
      ) : null}
    </header>
  )
}
