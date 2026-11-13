import { Outlet, useRouterState } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { AskKartaButton } from "@/features/ask-karta"
import {
  Bell,
  BookOpen,
  Brain,
  Cpu,
  Globe,
  KeyRound,
  Laptop,
  type IconComponent,
  Palette,
  Plug,
  Users,
} from "@/shared/ui/icons"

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
  icon: IconComponent
  /** The nav group it is listed under. */
  group: SettingsGroup
  /** Shown only to the owner and admins. */
  adminOnly?: boolean
  /** Context passed to Karta when asking for help from this section. */
  kartaPrompt?: string
}

/** The nav's groups, in order: what bots run on, what they can use, the app, the workspace. */
export const SETTINGS_GROUPS = ["Bots run on", "What bots can use", "App", "Workspace"] as const

export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]

/** The settings sections, in nav order. The app sidebar lists them while settings is open. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    to: "/settings/engines",
    label: "Engines",
    icon: Cpu,
    group: "Bots run on",
    kartaPrompt: "Help me choose what my bots run on",
  },
  {
    to: "/settings/api-keys",
    label: "API keys",
    icon: KeyRound,
    group: "Bots run on",
    kartaPrompt: "Do I need an API key? Help me decide",
  },
  {
    to: "/settings/runners",
    label: "Runners",
    icon: Laptop,
    group: "Bots run on",
    kartaPrompt: "Help me run my bots on this computer",
  },
  {
    to: "/settings/mcp",
    label: "Connectors",
    icon: Plug,
    group: "What bots can use",
    kartaPrompt: "Help me connect a service to my bots",
  },
  {
    to: "/settings/skills",
    label: "Skills",
    icon: BookOpen,
    group: "What bots can use",
    kartaPrompt: "Help me write a skill for one of my bots",
  },
  {
    to: "/settings/browser",
    label: "Browser sign-ins",
    icon: Globe,
    group: "What bots can use",
    kartaPrompt: "How do my bots sign in to websites?",
  },
  {
    to: "/settings/memory",
    label: "Memory",
    icon: Brain,
    group: "What bots can use",
    kartaPrompt: "What do you know about me?",
  },
  { to: "/settings/appearance", label: "Appearance", icon: Palette, group: "App" },
  { to: "/settings/notifications", label: "Notifications", icon: Bell, group: "App" },
  { to: "/settings/people", label: "People", icon: Users, group: "Workspace", adminOnly: true },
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
