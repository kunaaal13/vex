import { Link, Outlet, useRouteContext, useRouterState } from "@tanstack/react-router"
import { cn } from "cn"
import { useEffect, useRef, useState } from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import {
  isAdvancedSettingsPath,
  SETTINGS_SECTIONS,
  type SettingsSection,
} from "@/shared/lib/settings-sections"
import { Button } from "@/shared/ui/button"
import { PageBody } from "@/shared/ui/page-body"

/** Settings sections available to this user, in their shared navigation order. */
function settingsSectionsFor(admin: boolean): readonly SettingsSection[] {
  return SETTINGS_SECTIONS.filter(
    (section) => !section.advancedOnly && (admin || !section.adminOnly),
  )
}

/** Whether sections sit past the strip's trailing edge, so the edge should fade as a cue. */
function hasMoreAfter(scroller: HTMLElement): boolean {
  return scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1
}

/** The sidebar sections as a horizontal route list on phones. */
export function MobileSettingsStrip({ pathname, admin }: { pathname: string; admin: boolean }) {
  const list = useRef<HTMLElement>(null)
  const [moreAfter, setMoreAfter] = useState(false)
  const activePath = isAdvancedSettingsPath(pathname) ? "/settings/advanced" : pathname

  const measure = () => {
    const scroller = list.current

    if (scroller) setMoreAfter(hasMoreAfter(scroller))
  }

  useEventListener("resize", measure, { target: window })

  useEffect(() => {
    const scroller = list.current

    if (scroller) setMoreAfter(hasMoreAfter(scroller))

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
    setMoreAfter(hasMoreAfter(scroller))
  }, [activePath])

  return (
    <nav
      ref={list}
      aria-label="Settings sections"
      onScroll={measure}
      className={cn(
        "relative -mx-4 mb-5 flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto px-4 pb-0.5 md:hidden [&::-webkit-scrollbar]:hidden",
        // A trailing fade says more sections sit off-screen; it clears once the last one shows.
        moreAfter ? "mask-r-from-85%" : null,
      )}
    >
      {settingsSectionsFor(admin).map(({ to, label }) => (
        <Link
          key={to}
          to={to}
          aria-current={activePath === to ? "page" : undefined}
          className="group inline-flex h-11 shrink-0 items-center rounded-full outline-none focus-visible:focus-ring-inset"
        >
          <span
            className={cn(
              "inline-flex h-8 items-center rounded-full border px-3.5 text-md whitespace-nowrap transition-colors",
              activePath === to
                ? "border-control-edge bg-selected font-medium text-foreground"
                : "border-border text-muted-foreground group-hover:bg-hover group-hover:text-foreground",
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
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <PageBody>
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
        </PageBody>
      </main>
    </div>
  )
}
