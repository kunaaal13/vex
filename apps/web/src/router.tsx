import { QueryCache, QueryClient } from "@tanstack/react-query"
import { createRouter as createTanStackRouter, isRedirect } from "@tanstack/react-router"
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query"

import { viewTransitionTypes } from "@/shared/lib/screen-transition"

import { routeTree } from "./routeTree.gen"

/** Creates a request-local cache on the server and a navigation-stable cache in the browser. */
export function getRouter() {
  const queryClient = new QueryClient({
    queryCache: new QueryCache({
      // A read that lost its session (`readJson` in `shared/api/api-client.ts`) sends the user to sign in.
      onError: (error) => {
        if (isRedirect(error)) void router.navigate(error.options)
      },
    }),
    defaultOptions: {
      // One retry rides out a dropped request; a sign-in redirect is final.
      queries: {
        staleTime: 30_000,
        retry: (failures, error) => failures < 1 && !isRedirect(error),
      },
      mutations: { retry: false },
    },
  })

  const router = createTanStackRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // Phones slide screens in and out like an app (`screen-transition.ts`, `index.css`).
    defaultViewTransition: { types: viewTransitionTypes },
  })

  setupRouterSsrQueryIntegration({ router, queryClient })

  return router
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
