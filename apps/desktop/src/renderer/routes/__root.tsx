import { TanStackDevtools } from "@tanstack/react-devtools"
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  Link,
  Outlet,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
} from "@tanstack/react-router"
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools"
import { describeFailure, SessionExpiredError } from "@vex/core/shared/failure"

import { useDesktopNavigation } from "@/shared/hooks/use-desktop-navigation"
import { useThemeSync } from "@/shared/hooks/use-theme-sync"
import { useWindowGlass } from "@/shared/hooks/use-window-glass"
import { signInRoute } from "@/shared/lib/return-to"
import { Button } from "@/shared/ui/button"
import { TooltipProvider } from "@/shared/ui/tooltip"

// Out of the way of the chat composer: middle of the right edge, shown on hover.
const devtoolsConfig = { position: "middle-right", hideUntilHover: true } as const
const devtoolsPlugins = [{ name: "TanStack Router", render: <TanStackRouterDevtoolsPanel /> }]

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootLayout,
  errorComponent: RootError,
  notFoundComponent: NotFound,
})

/**
 * Any page that throws lands here instead of a blank screen: what could not load, the app's words
 * for why, and two ways on — render the page again, or reload the app.
 */
export function RootError({ error, reset }: { error: unknown; reset: () => void }) {
  const router = useRouter()

  const failure = describeFailure(error, "Try again or reload the app.")
  const message =
    failure.kind === "network" || failure.kind === "timeout"
      ? "Vex did not answer. Check your connection and try again."
      : failure.message

  return (
    <main data-error-page className="grid min-h-svh place-items-center px-4 py-12 sm:px-6">
      <div className="grid w-full max-w-md justify-items-center gap-6 text-center">
        <header className="grid gap-2">
          <h1 className="font-display text-xl leading-snug font-medium text-foreground">
            {failure.signIn ? "Your session ended" : "This page could not load"}
          </h1>
          <p className="text-md break-words text-muted-foreground">{message}</p>
        </header>
        <div className="flex flex-wrap justify-center gap-2">
          {failure.signIn ? (
            <Button
              render={
                <Link
                  {...signInRoute(
                    error instanceof SessionExpiredError ? error.returnTo : undefined,
                  )}
                />
              }
            >
              Sign in
            </Button>
          ) : (
            <Button onClick={() => void router.invalidate().then(reset)}>Try again</Button>
          )}
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Reload the app
          </Button>
        </div>
      </div>
    </main>
  )
}

/** A route that does not exist: the title and a quiet way home. */
function NotFound() {
  return (
    <main data-error-page className="grid min-h-svh place-items-center px-4 py-12 sm:px-6">
      <div className="grid w-full max-w-md justify-items-center gap-6 text-center">
        <h1 className="font-display text-xl leading-snug font-medium text-foreground">
          Page not found
        </h1>
        <p className="text-md text-muted-foreground">
          <Link
            to="/"
            className="rounded-sm text-foreground underline underline-offset-4 outline-none focus-visible:focus-ring"
          >
            Back to Home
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
      {import.meta.env.DEV ? (
        <TanStackDevtools config={devtoolsConfig} plugins={devtoolsPlugins} />
      ) : null}
    </QueryClientProvider>
  )
}
