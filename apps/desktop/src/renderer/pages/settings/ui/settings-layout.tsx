import { Link, Outlet, useRouteContext, useRouterState } from "@tanstack/react-router"
import { cn } from "cn"
import { useEffect, useRef } from "react"

import { AskVectorLink } from "@/features/ask-vector"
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
  Settings,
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
    | "/settings/advanced"
  label: string
  icon: IconComponent
  /** The nav group it is listed under. */
  group: SettingsGroup
  /** Shown only to the owner and admins. */
  adminOnly?: boolean
  /** Listed inside Advanced rather than in the main navigation. */
  advancedOnly?: boolean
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
    advancedOnly: true,
  },
  {
    to: "/settings/runners",
    label: "Runners",
    icon: Laptop,
    group: "Bots run on",
    vectorPrompt: "Help me run my bots on this computer",
    advancedOnly: true,
  },
  {
    to: "/settings/projects",
    label: "Projects",
    icon: Folder,
    group: "Bots run on",
    vectorPrompt: "Help me set up a project for my coding bots",
    advancedOnly: true,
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
    advancedOnly: true,
  },
  {
    to: "/settings/browser",
    label: "Browser sign-ins",
    icon: Globe,
    group: "What bots can use",
    vectorPrompt: "How do my bots sign in to websites?",
    advancedOnly: true,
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
  { to: "/settings/advanced", label: "Advanced", icon: Settings, group: "App" },
  { to: "/settings/people", label: "People", icon: Users, group: "Workspace", adminOnly: true },
]

/** Settings sections available to this user, in their shared navigation order. */
function settingsSectionsFor(admin: boolean): readonly SettingsSection[] {
  return SETTINGS_SECTIONS.filter(
    (section) => !section.advancedOnly && (admin || !section.adminOnly),
  )
}

/** Technical settings use the Advanced navigation entry. */
export function isAdvancedSettingsPath(pathname: string): boolean {
  return SETTINGS_SECTIONS.some(
    (section) => section.to === pathname && section.advancedOnly === true,
  )
}

/** The sidebar sections as a horizontal route list on phones. */
export function MobileSettingsStrip({ pathname, admin }: { pathname: string; admin: boolean }) {
  const list = useRef<HTMLElement>(null)
  const activePath = isAdvancedSettingsPath(pathname) ? "/settings/advanced" : pathname

  useEffect(() => {
    const scroller = list.current

    if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return

    const active = Array.from(scroller.querySelectorAll<HTMLAnchorElement>("a")).find(
      (link) => link.getAttribute("href") === activePath,
    )

    if (!active) return

    const left = active.offsetLeft - scroller.scrollLeft
    const right = left + active.offsetWidth

    if (left >= 0 && right <= scroller.clientWidth) return

    scroller.scrollTo({
      left: active.offsetLeft - (scroller.clientWidth - active.offsetWidth) / 2,
      behavior: "instant",
    })
  }, [activePath])

  return (
    <nav
      ref={list}
      aria-label="Settings sections"
      className="relative -mx-4 mb-5 flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto px-4 pb-0.5 md:hidden"
    >
      {settingsSectionsFor(admin).map(({ to, label }) => (
        <Link
          key={to}
          to={to}
          aria-current={activePath === to ? "page" : undefined}
          className="group inline-flex h-11 shrink-0 items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span
            className={cn(
              "inline-flex h-8 items-center rounded-full px-3.5 text-md font-medium whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none",
              activePath === to
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground ring-1 ring-border group-hover:bg-hover group-hover:text-foreground",
            )}
          >
            {label}
          </span>
        </Link>
      ))}
    </nav>
  )
}

/** Settings frame: the open section, device-wide mode and contextual help. */
export function SettingsLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const { user } = useRouteContext({ from: "/_authed" })

  const currentPath = pathname.replace(/\/$/, "")
  const section = SETTINGS_SECTIONS.find((item) => item.to === currentPath)
  const prompt = section?.vectorPrompt ?? `Help me with ${section?.label ?? "my settings"}`

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto w-full max-w-(--app-chat-max-width) px-4 pt-10 pb-24 sm:pt-14">
          <MobileSettingsStrip
            pathname={currentPath}
            admin={user.role === "owner" || user.role === "admin"}
          />
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            {section?.advancedOnly ? (
              <Link
                to="/settings/advanced"
                className="text-md text-muted-foreground hover:text-foreground"
              >
                ← Advanced
              </Link>
            ) : null}
            <AskVectorLink
              prompt={prompt}
              className="ml-auto text-md text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Ask Vector for help
            </AskVectorLink>
          </div>
          <Outlet />
        </div>
      </main>
    </div>
  )
}

/** The title block every settings section opens with. */
export const SettingsHeader = PageHeader
