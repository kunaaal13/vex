import { Link, useRouter } from "@tanstack/react-router"
import { describeFailure, SessionExpiredError } from "@vex/core/utils/failure"

import { signInRoute } from "@/shared/lib/return-to"
import { Button } from "@/shared/ui/button"
import { PageHeader } from "@/shared/ui/page-header"

/** What a route's error component receives from the router. */
export interface RouteErrorProps {
  error: unknown
  reset: () => void
}

/**
 * What could not load, the app's words for why, and two ways on: render the page again (its
 * loaders run again first), or reload the app.
 */
function RouteErrorBody({ error, reset }: RouteErrorProps) {
  const router = useRouter()

  const failure = describeFailure(error, "Try again or reload the app.")
  const message =
    failure.kind === "network" || failure.kind === "timeout"
      ? "Vex did not answer. Check your connection and try again."
      : failure.message

  return (
    <div className="grid w-full max-w-md justify-items-center gap-6 text-center">
      <PageHeader
        align="center"
        spaceAfter="none"
        title={failure.signIn ? "Your session ended" : "This page could not load"}
        description={<span className="break-words">{message}</span>}
      />
      <div className="flex flex-wrap justify-center gap-2">
        {failure.signIn ? (
          <Button
            render={
              <Link
                {...signInRoute(error instanceof SessionExpiredError ? error.returnTo : undefined)}
              />
            }
          >
            Sign in
          </Button>
        ) : (
          <Button onClick={() => void router.invalidate().then(reset)}>Try again</Button>
        )}
        <Button variant="outline" onClick={() => window.location.reload()}>
          Reload the app
        </Button>
      </div>
    </div>
  )
}

/** A page that failed before the app's shell could draw: the whole window. */
export function RootError(props: RouteErrorProps) {
  return (
    <main data-error-page className="grid min-h-svh place-items-center px-4 py-12 sm:px-6">
      <RouteErrorBody {...props} />
    </main>
  )
}

/**
 * Any other page that throws: the error fills that page's place, so the sidebar and the rest of
 * the shell around it stay usable. The router's `defaultErrorComponent`.
 */
export function RouteError(props: RouteErrorProps) {
  return (
    <div data-error-page className="grid flex-1 place-items-center px-4 py-12 sm:px-6">
      <RouteErrorBody {...props} />
    </div>
  )
}
