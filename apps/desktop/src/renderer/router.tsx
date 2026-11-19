import { QueryCache, QueryClient } from "@tanstack/react-query"
import { createRouter as createTanStackRouter, isRedirect } from "@tanstack/react-router"
import { SessionExpiredError } from "@vex/core/shared/failure"

import { signInRoute } from "@/shared/lib/return-to"
import { viewTransitionTypes } from "@/shared/lib/screen-transition"

import { routeTree } from "./routeTree.gen"

/** The app's router, with the query cache in its context for loaders. */
export function getRouter() {
  const queryClient = new QueryClient({
    queryCache: new QueryCache({
      // A read that lost its session (`readJson` in `shared/api/api-client.ts`) sends the user to sign in.
      onError: (error) => {
        if (isRedirect(error)) void router.navigate(error.options)

        if (error instanceof SessionExpiredError) void router.navigate(signInRoute(error.returnTo))
      },
    }),
    defaultOptions: {
      // One retry rides out a dropped request; a lost session is final.
      queries: {
        staleTime: 30_000,
        // The account's sockets already push every change these reads describe; refetching the
        // whole screen because the window regained focus only repeats work they already did.
        refetchOnWindowFocus: false,
        retry: (failures, error) =>
          failures < 1 && !isRedirect(error) && !(error instanceof SessionExpiredError),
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

  return router
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
