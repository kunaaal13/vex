import { Outlet, useRouterState } from "@tanstack/react-router"

import { AskVectorFloat } from "@/features/ask-vector"
import {
  Bell,
  BookOpen,
  Brain,
  Cpu,
  Folder,
  Globe,
  KeyRound,
  Laptop,
  type IconComponent,
  Palette,
  Plug,
  Users,
} from "@/shared/ui/icons"
import { PageHeader } from "@/shared/ui/page-header"

/** One settings section: its route, nav label and icon. */
export interface SettingsSection {
  to:
    | "/settings/engines"
    | "/settings/runners"
    | "/settings/projects"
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
  /** Context passed to Vector when asking for help from this section. */
  vectorPrompt?: string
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
    vectorPrompt: "Help me choose what my bots run on",
  },
  {
    to: "/settings/api-keys",
    label: "API keys",
    icon: KeyRound,
    group: "Bots run on",
    vectorPrompt: "Do I need an API key? Help me decide",
  },
  {
    to: "/settings/runners",
    label: "Runners",
    icon: Laptop,
    group: "Bots run on",
    vectorPrompt: "Help me run my bots on this computer",
  },
  {
    to: "/settings/projects",
    label: "Projects",
    icon: Folder,
    group: "Bots run on",
    vectorPrompt: "Help me set up a project for my coding bots",
  },
  {
    to: "/settings/mcp",
    label: "Connectors",
    icon: Plug,
    group: "What bots can use",
    vectorPrompt: "Help me connect a service to my bots",
  },
  {
    to: "/settings/skills",
    label: "Skills",
    icon: BookOpen,
    group: "What bots can use",
    vectorPrompt: "Help me write a skill for one of my bots",
  },
  {
    to: "/settings/browser",
    label: "Browser sign-ins",
    icon: Globe,
    group: "What bots can use",
    vectorPrompt: "How do my bots sign in to websites?",
  },
  {
    to: "/settings/memory",
    label: "Memory",
    icon: Brain,
    group: "What bots can use",
    vectorPrompt: "What do you know about me?",
  },
  { to: "/settings/appearance", label: "Appearance", icon: Palette, group: "App" },
  { to: "/settings/notifications", label: "Notifications", icon: Bell, group: "App" },
  { to: "/settings/people", label: "People", icon: Users, group: "Workspace", adminOnly: true },
]

/** Settings frame: the open section in a centred column, with Vector floating in the corner. */
export function SettingsLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })

  const section = SETTINGS_SECTIONS.find((item) => item.to === pathname.replace(/\/$/, ""))
  const prompt = section?.vectorPrompt ?? `Help me with ${section?.label ?? "my settings"}`

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto w-full max-w-(--app-chat-max-width) px-4 pt-10 pb-24 sm:pt-14">
          <Outlet />
        </div>
      </main>
      <AskVectorFloat prompt={prompt} />
    </div>
  )
}

/** The title block every settings section opens with. */
export const SettingsHeader = PageHeader
