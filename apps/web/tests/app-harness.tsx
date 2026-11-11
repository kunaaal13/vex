import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render } from "@testing-library/react"
import type { ReactNode } from "react"

import { AlertProvider } from "../src/shared/ui/alert"

/**
 * Renders `ui` as the `/` page of a memory router (with `/elsewhere` to navigate to), under a
 * fresh QueryClient and the app's AlertProvider: enough for forms, links and navigation guards.
 */
export async function renderPage(ui: () => ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = createRootRoute({ component: Outlet })
  const page = createRoute({ getParentRoute: () => root, path: "/", component: ui })
  const elsewhere = createRoute({
    getParentRoute: () => root,
    path: "/elsewhere",
    component: () => <p>Elsewhere</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([page, elsewhere]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })

  await router.load()

  const view = render(
    <QueryClientProvider client={client}>
      <AlertProvider>
        <RouterProvider router={router} />
      </AlertProvider>
    </QueryClientProvider>,
  )

  return { ...view, router, client }
}
