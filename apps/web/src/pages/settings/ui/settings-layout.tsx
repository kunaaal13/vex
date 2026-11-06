import { Link, Outlet } from "@tanstack/react-router"
import { Bell, BookOpen, Brain, Cpu, KeyRound, Laptop, type LucideIcon, Plug } from "lucide-react"
import type { ReactNode } from "react"

interface Section {
  to:
    | "/settings/engines"
    | "/settings/runners"
    | "/settings/api-keys"
    | "/settings/mcp"
    | "/settings/skills"
    | "/settings/memory"
    | "/settings/notifications"
  label: string
  icon: LucideIcon
}

const SECTIONS: readonly Section[] = [
  { to: "/settings/engines", label: "Engines", icon: Cpu },
  { to: "/settings/runners", label: "Runners", icon: Laptop },
  { to: "/settings/api-keys", label: "API keys", icon: KeyRound },
  { to: "/settings/mcp", label: "MCP servers", icon: Plug },
  { to: "/settings/skills", label: "Skills", icon: BookOpen },
  { to: "/settings/memory", label: "Memory", icon: Brain },
  { to: "/settings/notifications", label: "Notifications", icon: Bell },
]

const ACTIVE_LINK = { className: "bg-muted font-medium text-foreground" }

/** Settings frame: section nav (a side list on wide screens, tabs on phones) and the open section. */
export function SettingsLayout() {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 sm:p-8 md:flex-row md:gap-10">
        <nav aria-label="Settings" className="shrink-0 md:w-48">
          <h1 className="mb-4 hidden text-lg font-semibold md:block">Settings</h1>
          <ul className="flex gap-1 overflow-x-auto md:flex-col">
            {SECTIONS.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <Link
                  to={to}
                  className="flex items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  activeProps={ACTIVE_LINK}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 flex-1">
          <Outlet />
        </div>
      </div>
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
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b pb-4">
      <div className="grid gap-1">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="max-w-prose text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </header>
  )
}
