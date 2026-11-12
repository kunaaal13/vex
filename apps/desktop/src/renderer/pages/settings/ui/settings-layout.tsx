import { Outlet, useRouterState } from "@tanstack/react-router"
import {
  Bell,
  BookOpen,
  Brain,
  Cpu,
  Globe,
  KeyRound,
  Laptop,
  type LucideIcon,
  Palette,
  Plug,
  Users,
} from "lucide-react"
import type { ReactNode } from "react"

import { AskKartaButton } from "@/features/ask-karta"

/** One settings section: its route, nav label and icon. */
export interface SettingsSection {
  to:
    | "/settings/engines"
    | "/settings/runners"
    | "/settings/api-keys"
    | "/settings/mcp"
    | "/settings/browser"
    | "/settings/skills"
    | "/settings/memory"
    | "/settings/notifications"
    | "/settings/appearance"
    | "/settings/people"
  label: string
  icon: LucideIcon
  /** Shown only to the owner and admins. */
  adminOnly?: boolean
  /** Context passed to Karta when asking for help from this section. */
  kartaPrompt?: string
}

/** The settings sections, in nav order. The app sidebar lists them while settings is open. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    to: "/settings/engines",
    label: "Engines",
    icon: Cpu,
    kartaPrompt: "Help me choose what my bots run on",
  },
  {
    to: "/settings/runners",
    label: "Runners",
    icon: Laptop,
    kartaPrompt: "Help me run my bots on this computer",
  },
  {
    to: "/settings/api-keys",
    label: "API keys",
    icon: KeyRound,
    kartaPrompt: "Do I need an API key? Help me decide",
  },
  {
    to: "/settings/mcp",
    label: "MCP servers",
    icon: Plug,
    kartaPrompt: "Help me connect a service to my bots",
  },
  {
    to: "/settings/browser",
    label: "Browser sign-ins",
    icon: Globe,
    kartaPrompt: "How do my bots sign in to websites?",
  },
  {
    to: "/settings/skills",
    label: "Skills",
    icon: BookOpen,
    kartaPrompt: "Help me write a skill for one of my bots",
  },
  {
    to: "/settings/memory",
    label: "Memory",
    icon: Brain,
    kartaPrompt: "What do you know about me?",
  },
  { to: "/settings/notifications", label: "Notifications", icon: Bell },
  { to: "/settings/appearance", label: "Appearance", icon: Palette },
  { to: "/settings/people", label: "People", icon: Users, adminOnly: true },
]

/** Settings frame: the open section, centred. The app sidebar shows the section list. */
export function SettingsLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })

  const section = SETTINGS_SECTIONS.find((item) => item.to === pathname.replace(/\/$/, ""))
  const prompt = section?.kartaPrompt ?? `Help me with ${section?.label ?? "my settings"}`

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl p-4 sm:p-8">
          <Outlet />
        </div>
      </div>
      <footer className="flex shrink-0 px-4 py-4 sm:px-8 sm:py-6">
        <AskKartaButton prompt={prompt} />
      </footer>
    </div>
  )
}

/** The title block every settings section opens with. */
export function SettingsHeader({
  title,
  description,
  action,
}: {
  title: string
  description: ReactNode
  action?: ReactNode
}) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="grid min-w-0 flex-1 gap-1">
        <h1 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.02em]">
          {title}
        </h1>
        <p className="max-w-prose text-md text-muted-foreground">{description}</p>
      </div>
      {action ? <div className="flex shrink-0 gap-2">{action}</div> : null}
    </header>
  )
}
