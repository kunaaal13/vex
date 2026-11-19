import { Link } from "@tanstack/react-router"
import type { FailedReply, UserErrorKind } from "@vex/core/chat/user-errors"

import { Button } from "@/shared/ui/button"
import { CircleAlert, Copy, RotateCcw, StepForward } from "@/shared/ui/icons"
import { toast } from "@/shared/ui/toast"

/** Where a kind's fix lives in Settings; kinds without one offer Try again. */
const SETTINGS_FIX: Partial<
  Record<
    UserErrorKind,
    { to: "/settings/engines" | "/settings/api-keys" | "/settings/runners"; label: string }
  >
> = {
  signin: { to: "/settings/engines", label: "Sign in again" },
  key: { to: "/settings/api-keys", label: "Open connections" },
  runner: { to: "/settings/runners", label: "Open computers" },
}

/** Kinds where sending the same message again is the fix. */
const RETRY_KINDS = new Set<UserErrorKind>(["blocked", "network", "rate", "unknown"])

/** The failure said what it was, but only a fresh page shows what was kept. */
const RELOAD_KINDS = new Set<UserErrorKind>(["storage"])

/** What a failure with no words of its own says: true of every reply that stopped short. */
const STOPPED_EARLY = "This reply stopped early."

/**
 * Why a reply failed and the one thing to do: a Settings link, Try again (the last message back in
 * the composer), a reload for a reply that could not be saved, plus the reference to copy. Older
 * failures written without a reference say only that the reply stopped early, and still offer the
 * way on. A reply that already used tools offers Continue instead of Try again: resending could
 * repeat what they did, so the composer gets a message asking the bot to check first and finish.
 */
export function FailedReplyNote({
  failure,
  ranTools,
  onRetry,
}: {
  failure: FailedReply
  ranTools: boolean
  onRetry: () => void
}) {
  const fix = SETTINGS_FIX[failure.kind]
  const retryable = RETRY_KINDS.has(failure.kind) && failure.ref !== "rate/limit"
  const reloadable = RELOAD_KINDS.has(failure.kind)

  return (
    <div
      role="alert"
      className="mt-2 grid gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2"
    >
      <p className="flex gap-2 text-sm">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
        {failure.message || STOPPED_EARLY}
      </p>
      {retryable && ranTools ? (
        <p className="text-xs text-muted-foreground">
          The bot already used tools here, so sending the same message could repeat them. Continue
          puts a message in the composer that asks it to check what already happened, then finish.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {fix ? (
          <Button size="sm" variant="outline" render={<Link to={fix.to} />}>
            {fix.label}
          </Button>
        ) : null}
        {reloadable ? (
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            <RotateCcw aria-hidden="true" /> Reload
          </Button>
        ) : null}
        {retryable && !ranTools ? (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RotateCcw aria-hidden="true" /> Try again
          </Button>
        ) : null}
        {retryable && ranTools ? (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <StepForward aria-hidden="true" /> Continue
          </Button>
        ) : null}
        {failure.ref ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => {
              void navigator.clipboard.writeText(failure.ref).then(
                () => toast.success("Reference copied"),
                () => toast.error("Could not copy"),
              )
            }}
          >
            <Copy aria-hidden="true" />
            <code className="text-2xs">{failure.ref}</code>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
