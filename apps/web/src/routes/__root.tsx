import { errorMessage } from "@kriyabot/shared/errors"
import { TanStackDevtools } from "@tanstack/react-devtools"
import type { QueryClient } from "@tanstack/react-query"
import {
  type ErrorComponentProps,
  HeadContent,
  Link,
  Scripts,
  createRootRouteWithContext,
} from "@tanstack/react-router"
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools"
import type { ReactNode } from "react"

import { THEME_BOOT_SCRIPT } from "@/shared/lib/theme"
import { TooltipProvider } from "@/shared/ui/tooltip"

import appCss from "@/app/styles/index.css?url"

// Out of the way of the chat composer: middle of the right edge, shown on hover.
const devtoolsConfig = { position: "middle-right", hideUntilHover: true } as const

const devtoolsPlugins = [{ name: "TanStack Router", render: <TanStackRouterDevtoolsPanel /> }]

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Kriya" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      // The Sidekick mark (shared/ui/brand-mark.tsx) as a static file, for the browser tab.
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
    ],
  }),
  shellComponent: RootDocument,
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

function RootDocument({ children }: { children: ReactNode }) {
  return (
    // The theme script sets a class on <html> before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="antialiased">
        <TooltipProvider>{children}</TooltipProvider>
        <TanStackDevtools config={devtoolsConfig} plugins={devtoolsPlugins} />
        <Scripts />
      </body>
    </html>
  )
}
