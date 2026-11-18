/**
 * The bot settings navigation: the sections a bot's settings lists, their groups and routes.
 *
 * It lives in `shared` because the app's sidebar lists these sections while one is open, on every
 * chat screen; the pages behind them are only opened on a visit.
 */
import {
  BookOpen,
  Brain,
  CalendarClock,
  Cpu,
  type IconComponent,
  LayoutTemplate,
  ShieldCheck,
  UserRound,
  Webhook as WebhookIcon,
} from "@/shared/ui/icons"

type SectionPath =
  | "/bots/$botId/settings"
  | "/bots/$botId/settings/engine"
  | "/bots/$botId/settings/tools"
  | "/bots/$botId/settings/skills"
  | "/bots/$botId/settings/memory"
  | "/bots/$botId/settings/routines"
  | "/bots/$botId/settings/webhooks"
  | "/bots/$botId/settings/template"

/** The groups a bot's settings sections are listed under, in order. */
export const BOT_SETTINGS_GROUPS = ["General", "Automation", "Sharing", "Advanced"] as const

export type BotSettingsGroup = (typeof BOT_SETTINGS_GROUPS)[number]

/** A bot's settings sections, in nav order; the app sidebar lists them while one is open. */
export const BOT_SETTINGS_SECTIONS: readonly {
  to: SectionPath
  label: string
  icon: IconComponent
  group: BotSettingsGroup
}[] = [
  { to: "/bots/$botId/settings", label: "Profile", icon: UserRound, group: "General" },
  { to: "/bots/$botId/settings/memory", label: "Memory", icon: Brain, group: "General" },
  {
    to: "/bots/$botId/settings/routines",
    label: "Routines",
    icon: CalendarClock,
    group: "Automation",
  },
  {
    to: "/bots/$botId/settings/template",
    label: "Template",
    icon: LayoutTemplate,
    group: "Sharing",
  },
  { to: "/bots/$botId/settings/engine", label: "Engine", icon: Cpu, group: "Advanced" },
  {
    to: "/bots/$botId/settings/tools",
    label: "Permissions & apps",
    icon: ShieldCheck,
    group: "Advanced",
  },
  { to: "/bots/$botId/settings/skills", label: "Skills", icon: BookOpen, group: "Advanced" },
  {
    to: "/bots/$botId/settings/webhooks",
    label: "Webhooks",
    icon: WebhookIcon,
    group: "Advanced",
  },
]
