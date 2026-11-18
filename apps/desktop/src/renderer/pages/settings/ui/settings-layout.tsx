import { Link, Outlet, useRouteContext, useRouterState } from "@tanstack/react-router"
import { cn } from "cn"
import { useEffect, useRef } from "react"

import {
  SETTINGS_SECTIONS,
  type SettingsSection,
  isAdvancedSettingsPath,
} from "@/shared/lib/settings-sections"
import { PageHeader } from "@/shared/ui/page-header"

/** Settings sections available to this user, in their shared navigation order. */
function settingsSectionsFor(admin: boolean): readonly SettingsSection[] {
  return SETTINGS_SECTIONS.filter(
    (section) => !section.advancedOnly && (admin || !section.adminOnly),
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
      className="relative -mx-4 mb-5 flex items-center gap-1.5 overflow-x-auto px-4 pb-0.5 md:hidden"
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

/** Settings frame and navigation for the open section. */
export function SettingsLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const { user } = useRouteContext({ from: "/_authed" })

  const currentPath = pathname.replace(/\/$/, "")
  const section = SETTINGS_SECTIONS.find((item) => item.to === currentPath)

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
          <MobileSettingsStrip
            pathname={currentPath}
            admin={user.role === "owner" || user.role === "admin"}
          />
          {section?.advancedOnly ? (
            <Link
              to="/settings/advanced"
              className="mb-4 inline-flex text-md text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              ← Advanced
            </Link>
          ) : null}
          <Outlet />
        </div>
      </main>
    </div>
  )
}

/** The title block every settings section opens with. */
export const SettingsHeader = PageHeader
