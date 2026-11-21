import type { ReactNode } from "react"

import { ErrorBoundary } from "@/shared/ui/error-boundary"

/** What a row that failed to draw shows in its place, with a way to draw it again. */
function rowFallback(retry: () => void) {
  return (
    <p role="alert" className="text-xs text-muted-foreground">
      This part of the chat could not be shown.{" "}
      <button
        type="button"
        className="underline underline-offset-2 hover:text-foreground"
        onClick={retry}
      >
        Try again
      </button>
    </p>
  )
}

const logRowError = (cause: unknown) => console.error("A chat row failed to render", cause)

/**
 * One transcript row that failed to draw shows a short note in its place; the rest of the chat
 * stays on screen.
 */
export function RowBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary onError={logRowError} fallback={rowFallback}>
      {children}
    </ErrorBoundary>
  )
}
