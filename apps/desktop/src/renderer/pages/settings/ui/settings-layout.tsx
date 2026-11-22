import { Link, Outlet, useRouteContext, useRouterState } from "@tanstack/react-router"
import { cn } from "cn"
import { useEffect, useRef } from "react"

import {
  isAdvancedSettingsPath,
  SETTINGS_SECTIONS,
  type SettingsSection,
} from "@/shared/lib/settings-sections"
import { Button } from "@/shared/ui/button"
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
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
      className="relative -mx-4 mb-5 flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto px-4 pb-0.5 md:hidden [&::-webkit-scrollbar]:hidden"
    >
      {settingsSectionsFor(admin).map(({ to, label }) => (
        <Link
          key={to}
          to={to}
          aria-current={activePath === to ? "page" : undefined}
          className="group inline-flex h-11 shrink-0 items-center rounded-md outline-none focus-visible:focus-ring-inset"
        >
          <span
            className={cn(
              "inline-flex h-8 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none",
              activePath === to
                ? "bg-accent text-foreground"
                : "text-muted-foreground group-hover:bg-hover group-hover:text-foreground",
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        <AmbientBackground dotMask="[mask-image:radial-gradient(ellipse_75%_65%_at_50%_42%,#000_30%,transparent_78%)]" />
        <div className="relative mx-auto w-full max-w-3xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
          <MobileSettingsStrip
            pathname={currentPath}
            admin={user.role === "owner" || user.role === "admin"}
          />
          {user.onboarding === "later" ? (
            <Button variant="outline" size="sm" className="mb-5" render={<Link to="/onboarding" />}>
              Continue setup
            </Button>
          ) : null}
          <Outlet />
        </div>
      </main>
    </div>
  )
}

/** The title block every settings section opens with. */
export const SettingsHeader = PageHeader
