import { TanStackDevtools } from "@tanstack/react-devtools"
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools"

// Out of the way of the chat composer: middle of the right edge, shown on hover.
const devtoolsConfig = { position: "middle-right", hideUntilHover: true } as const
const devtoolsPlugins = [{ name: "TanStack Router", render: <TanStackRouterDevtoolsPanel /> }]

/** The router's dev tools panel; loaded only in development builds (`routes/__root.tsx`). */
export function RouterDevtools() {
  return <TanStackDevtools config={devtoolsConfig} plugins={devtoolsPlugins} />
}
