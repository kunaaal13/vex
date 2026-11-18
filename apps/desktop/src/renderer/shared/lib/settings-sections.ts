/**
 * The settings navigation: which sections exist, what they are called and where they point.
 *
 * It lives in `shared` because the app's sidebar lists these sections on every screen, while the
 * pages behind them are only opened on a visit. Read from a page slice, the table would drag every
 * settings screen into the first paint.
 */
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
  ShieldCheck,
  Users,
} from "@/shared/ui/icons"

/** One settings section: its route, nav label and icon. */
export interface SettingsSection {
  to:
    | "/settings/engines"
    | "/settings/runners"
    | "/settings/projects"
    | "/settings/api-keys"
    | "/settings/mcp"
    | "/settings/permissions"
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
}

/** The nav's groups, in order: what bots run on, what they can use, the app, the workspace. */
export const SETTINGS_GROUPS = ["Bots run on", "What bots can use", "App", "Workspace"] as const

export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]

/** The settings sections, in nav order. The app sidebar lists them while settings is open. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    to: "/settings/engines",
    label: "Models & Plans",
    icon: Cpu,
    group: "Bots run on",
  },
  {
    to: "/settings/api-keys",
    label: "Connections",
    icon: KeyRound,
    group: "Bots run on",
    advancedOnly: true,
  },
  {
    to: "/settings/runners",
    label: "Computers",
    icon: Laptop,
    group: "Bots run on",
    advancedOnly: true,
  },
  {
    to: "/settings/projects",
    label: "Projects",
    icon: Folder,
    group: "Bots run on",
    advancedOnly: true,
  },
  {
    to: "/settings/mcp",
    label: "Connected apps",
    icon: Plug,
    group: "What bots can use",
  },
  {
    to: "/settings/permissions",
    label: "Permissions",
    icon: ShieldCheck,
    group: "What bots can use",
  },
  {
    to: "/settings/skills",
    label: "Skills",
    icon: BookOpen,
    group: "What bots can use",
    advancedOnly: true,
  },
  {
    to: "/settings/browser",
    label: "Browser sign-ins",
    icon: Globe,
    group: "What bots can use",
    advancedOnly: true,
  },
  {
    to: "/settings/memory",
    label: "Memory",
    icon: Brain,
    group: "What bots can use",
  },
  { to: "/settings/appearance", label: "Appearance", icon: Palette, group: "App" },
  { to: "/settings/notifications", label: "Notifications", icon: Bell, group: "App" },
  { to: "/settings/advanced", label: "Advanced", icon: Settings, group: "App" },
  { to: "/settings/people", label: "People", icon: Users, group: "Workspace", adminOnly: true },
]

/** Technical settings use the Advanced navigation entry. */
export function isAdvancedSettingsPath(pathname: string): boolean {
  return SETTINGS_SECTIONS.some(
    (section) => section.to === pathname && section.advancedOnly === true,
  )
}
