import { Link, useLocation } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { TAB_PAGES } from "@/shared/lib/screen-transition"
import { CalendarClock, House, Inbox, Settings, UsersRound } from "@/shared/ui/icons"
import { useSidebar } from "@/shared/ui/sidebar"

const TAB =
  "relative grid min-w-0 flex-1 justify-items-center gap-0.5 rounded-md pt-1.5 text-2xs font-medium text-muted-foreground transition-[color,scale] duration-(--motion-press) outline-none active:scale-94 focus-visible:focus-ring-inset [&_svg]:size-5.5"

/** The current tab: foreground ink and a bar on its top edge, so it never rests on colour alone. */
const ACTIVE_TAB = {
  className:
    "text-foreground before:absolute before:top-0 before:h-0.5 before:w-6 before:rounded-full before:bg-foreground",
}

/**
 * Phones get a bottom tab bar on top-level pages: Home, Inbox (with what needs you), Bots
 * (the bot list, in the sidebar sheet), Routines and Settings. Sits above the home bar.
 */
export function MobileTabBar({ needsYou }: { needsYou: number }) {
  // Top-level pages show the tab bar; a chat, a room or a settings page takes the whole screen.
  const pathname = useLocation({ select: (location) => location.pathname })
  const { setOpenMobile } = useSidebar()

  if (!TAB_PAGES.has(pathname)) return null

  return (
    <nav
      aria-label="Main"
      className="flex shrink-0 border-t border-app-surface-divider bg-app-content pb-[max(0.375rem,env(safe-area-inset-bottom))] [view-transition-name:tab-bar] md:hidden"
    >
      <TabLink to="/" label="Home" icon={<House aria-hidden="true" />} />
      <TabLink to="/inbox" label="Inbox" icon={<Inbox aria-hidden="true" />} badge={needsYou} />
      <button type="button" className={TAB} onClick={() => setOpenMobile(true)}>
        <UsersRound aria-hidden="true" />
        Bots
      </button>
      <TabLink to="/routines" label="Routines" icon={<CalendarClock aria-hidden="true" />} />
      <TabLink to="/settings" label="Settings" icon={<Settings aria-hidden="true" />} />
    </nav>
  )
}

function TabLink({
  to,
  label,
  icon,
  badge = 0,
}: {
  to: "/" | "/inbox" | "/routines" | "/settings"
  label: string
  icon: ReactNode
  badge?: number
}) {
  return (
    <Link to={to} className={TAB} activeOptions={{ exact: to === "/" }} activeProps={ACTIVE_TAB}>
      {icon}
      {label}
      {badge > 0 ? (
        <span className="absolute top-0.5 left-1/2 ml-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-2xs leading-4 font-medium text-primary-foreground tabular-nums">
          {badge > 99 ? "99+" : badge}
          <span className="sr-only"> need you</span>
        </span>
      ) : null}
    </Link>
  )
}
