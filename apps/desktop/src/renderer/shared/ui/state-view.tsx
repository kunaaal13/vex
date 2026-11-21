// The three states a screen or a section shows instead of its content: loading, empty and failed.
// One size, one type and one alignment for all three, so a list that is loading, empty or broken
// reads as the same place in three moods.
//
// Alignment: start-aligned with the content they replace, inside the page column (`PageBody`) or
// the section they belong to. Never centred in the window: a centred line on one screen and a
// start-aligned one on the next is the drift this family exists to stop.

import { cn } from "cn"
import type * as React from "react"

import { Button } from "@/shared/ui/button"
import { CopyButton } from "@/shared/ui/copy-button"
import { Delayed } from "@/shared/ui/delayed"

/** The shell every state shares: start-aligned, body size, muted, a little air above and below. */
const STATE_CLASS = "grid justify-items-start gap-3 py-6 text-md text-pretty text-muted-foreground"

/**
 * A loading line, shown only after `delay` so a fast load never flashes it. It is a polite
 * status (`<output>`), so a screen reader hears it once it appears.
 */
function LoadingState({
  children = "Loading…",
  delay,
  className,
}: {
  /** What is loading, as a sentence ("Loading routines…"). */
  children?: React.ReactNode
  /** Milliseconds before the line shows; `Delayed`'s default when omitted. */
  delay?: number
  className?: string
}) {
  return (
    <Delayed ms={delay}>
      <output data-slot="loading-state" className={cn(STATE_CLASS, "block", className)}>
        {children}
      </output>
    </Delayed>
  )
}

/** An empty list or screen: a title, an optional line saying what fills it, and one action. */
function EmptyState({
  title,
  description,
  action,
  className,
}: {
  /** What is empty, in words ("No routines yet"). */
  title: React.ReactNode
  /** What fills it, or how to start ("Ask a bot to check something every morning."). */
  description?: React.ReactNode
  /** One way forward, usually a Button or link. */
  action?: React.ReactNode
  className?: string
}) {
  return (
    <div data-slot="empty-state" className={cn(STATE_CLASS, className)}>
      <div className="grid gap-1">
        <p className="font-medium text-foreground">{title}</p>
        {description ? <p>{description}</p> : null}
      </div>
      {action}
    </div>
  )
}

/** Props for a failure that can be tried again: `onRetry` is then required. */
type RetryableError = {
  /** Runs the failed load again (`query.refetch`). */
  onRetry: () => void
  /** The retry button's words; "Try again" unless a more exact verb fits ("Reload bots"). */
  retryLabel?: string
  /** True while the retry runs: the button shows it and ignores more presses. */
  retrying?: boolean
}

/** Props for a failure retrying cannot fix (a deleted record, a missing permission). */
type FinalError = {
  onRetry?: never
  retryLabel?: never
  retrying?: never
}

/**
 * A load that failed: what failed, a Try again button when retrying can help, and an optional
 * failure reference the reader can copy into a report. An alert, so it is announced when it
 * replaces the content.
 */
function ErrorState({
  message,
  reference,
  onRetry,
  retryLabel = "Try again",
  retrying = false,
  action,
  className,
}: {
  /** What failed, as a sentence ("Couldn't load routines."). Not the raw error text alone. */
  message: React.ReactNode
  /** A request or failure id to copy; shown in monospace with a copy button. */
  reference?: string
  /** Another way forward beside (or instead of) retry, such as a settings link. */
  action?: React.ReactNode
  className?: string
} & (RetryableError | FinalError)) {
  const showActions = Boolean(onRetry) || Boolean(action)

  return (
    <div data-slot="error-state" role="alert" className={cn(STATE_CLASS, className)}>
      <p className="text-destructive">{message}</p>
      {reference ? (
        <p className="flex items-center gap-1.5 text-xs">
          <span>Reference</span>
          <code className="font-mono text-foreground select-all">{reference}</code>
          <CopyButton text={reference} label="Copy failure reference" />
        </p>
      ) : null}
      {showActions ? (
        <div className="flex flex-wrap items-center gap-2">
          {onRetry ? (
            <Button variant="outline" size="sm" disabled={retrying} onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : null}
          {action}
        </div>
      ) : null}
    </div>
  )
}

export { EmptyState, ErrorState, LoadingState }
