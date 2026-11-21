import { QueryCache, QueryClient } from "@tanstack/react-query"
import { createRouter as createTanStackRouter, isRedirect } from "@tanstack/react-router"
import { SessionExpiredError } from "@vex/core/utils/failure"

import { RouteError } from "@/app/layout/route-error"
import { forgetSession } from "@/shared/auth/session"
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

        if (error instanceof SessionExpiredError) {
          forgetSession()
          void router.navigate(signInRoute(error.returnTo))
        }
      },
    }),
    defaultOptions: {
      // One retry rides out a dropped request; a lost session is final.
      queries: {
        staleTime: 30_000,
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
    // A page that throws fails in its own place, inside the shell; the root keeps its own.
    defaultErrorComponent: RouteError,
  })

  return router
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
