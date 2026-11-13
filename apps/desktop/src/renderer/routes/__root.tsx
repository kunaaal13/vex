import { errorMessage } from "@kriyabot/shared/errors"
import { TanStackDevtools } from "@tanstack/react-devtools"
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  type ErrorComponentProps,
  Link,
  Outlet,
  createRootRouteWithContext,
} from "@tanstack/react-router"
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools"

import { useDesktopNavigation } from "@/shared/hooks/use-desktop-navigation"
import { useWindowGlass } from "@/shared/hooks/use-window-glass"
import { TooltipProvider } from "@/shared/ui/tooltip"

// Out of the way of the chat composer: middle of the right edge, shown on hover.
const devtoolsConfig = { position: "middle-right", hideUntilHover: true } as const
const devtoolsPlugins = [{ name: "TanStack Router", render: <TanStackRouterDevtoolsPanel /> }]

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootLayout,
  errorComponent: RootError,
  notFoundComponent: NotFound,
})

/** Any page that throws lands here instead of a blank screen. */
function RootError({ error, reset }: ErrorComponentProps) {
  return (
    <main className="grid min-h-svh place-items-center p-8">
      <div className="grid max-w-md justify-items-center gap-3 text-center">
        <h1 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.02em]">
          Something went wrong
        </h1>
        <p className="text-sm break-words text-muted-foreground">
          {errorMessage(error, "The page failed to load.")}
        </p>
        <button
          type="button"
          className="rounded-md border px-3 py-1.5 text-sm hover:bg-accent"
          onClick={() => {
            reset()
            window.location.reload()
          }}
        >
          Reload
        </button>
      </div>
    </main>
  )
}

function NotFound() {
  return (
    <main className="grid min-h-svh place-items-center p-8">
      <div className="grid justify-items-center gap-3 text-center">
        <h1 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.02em]">
          Page not found
        </h1>
        <Link to="/" className="text-sm underline underline-offset-4">
          Back to your bots
        </Link>
      </div>
    </main>
  )
}

/** Every page: the shared query cache, tooltips, and the router's dev tools in development. */
function RootLayout() {
  const { queryClient } = Route.useRouteContext()

  useDesktopNavigation()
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
