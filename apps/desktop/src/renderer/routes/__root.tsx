import { type QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { Link, Outlet, createRootRouteWithContext, useRouterState } from "@tanstack/react-router"
import { lazy, Suspense } from "react"

import { RootError } from "@/app/layout/route-error"
import { useDesktopNavigation } from "@/shared/hooks/use-desktop-navigation"
import { useThemeSync } from "@/shared/hooks/use-theme-sync"
import { useWindowGlass } from "@/shared/hooks/use-window-glass"
import { PageHeader, QUIET_LINK } from "@/shared/ui/page-header"
import { TooltipProvider } from "@/shared/ui/tooltip"

// Production builds drop the branch, so the dev tools never reach the shipped bundle.
const RouterDevtools = import.meta.env.DEV
  ? lazy(() =>
      import("@/app/devtools/router-devtools").then((module) => ({
        default: module.RouterDevtools,
      })),
    )
  : null

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootLayout,
  errorComponent: RootError,
  notFoundComponent: NotFound,
})

/** A route that does not exist: the title and a quiet way home. */
function NotFound() {
  return (
    <main data-error-page className="grid min-h-svh place-items-center px-4 py-12 sm:px-6">
      <div className="grid w-full max-w-md justify-items-center gap-6 text-center">
        <PageHeader align="center" spaceAfter="none" title="Page not found" />
        <p className="text-md text-muted-foreground">
          <Link to="/" className={QUIET_LINK}>
            Back to your bots
          </Link>
        </p>
      </div>
    </main>
  )
}

/** Every page: the shared query cache, tooltips, and the router's dev tools in development. */
function RootLayout() {
  const { queryClient } = Route.useRouteContext()

  useDesktopNavigation()
  // Before sign-in there is no account to hold a theme, so the window follows the system there.
  useThemeSync(useRouterState({ select: (state) => state.location.pathname }) === "/sign-in")
  // The window's glass (translucent by default) applies from the first page, sign-in included.
  useWindowGlass()

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Outlet />
      </TooltipProvider>
      {RouterDevtools ? (
        <Suspense fallback={null}>
          <RouterDevtools />
        </Suspense>
      ) : null}
    </QueryClientProvider>
  )
}
