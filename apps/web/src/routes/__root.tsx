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

import { LAUNCH_SPLASH_LINKS } from "@/shared/lib/launch-splash"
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
      // `viewport-fit=cover`: the installed app draws edge to edge; `safe-area` padding keeps
      // content clear of the notch and the home bar.
      {
        name: "viewport",
        content:
          "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
      },
      { title: "Kriya" },
      { name: "application-name", content: "Kriya" },
      // Set to the active theme's background by `THEME_BOOT_SCRIPT` and `applyTheme`.
      { name: "theme-color", content: "#101010" },
      // iOS: open from the Home Screen without Safari's bars, below the status bar.
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Kriya" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      // The Sidekick mark (shared/ui/brand-mark.tsx) as a static file, for the browser tab.
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      // The dark set; `applyTheme` swaps in the light manifest and touch icon for a light theme.
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      ...LAUNCH_SPLASH_LINKS,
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
