import { Link } from "@tanstack/react-router"

import type { ConnectionState } from "@/shared/api/bot-thread"
import { returnTo } from "@/shared/lib/return-to"
import { Button } from "@/shared/ui/button"
import { Unplug } from "@/shared/ui/icons"

interface StripWords {
  /** What happened, as the strongest words in the strip. */
  lead: string
  /** What carries on without the person, or what they have to do. */
  tail: (busy: boolean) => string
}

const WORDS = {
  lost: {
    lead: "Connection lost.",
    tail: (busy) =>
      busy
        ? "Reconnecting on its own. The bot may still be working, and the reply so far stays here."
        : "Reconnecting on its own. Nothing you wrote is lost.",
  },
  ended: {
    lead: "Session ended.",
    tail: () => "Sign in again to keep this chat working.",
  },
  disabled: {
    lead: "Your account is turned off.",
    tail: () => "Ask the owner of this Vex to turn it back on.",
  },
} satisfies Record<Exclude<ConnectionState, "open">, StripWords>

/**
 * The chat's socket dropped: while a reconnect is already running, Retry replays the turn now
 * instead of waiting for the next attempt. A session the server ended asks for a sign-in and a
 * turned-off account asks its owner to turn it back on: neither is a connection to wait for, and
 * signing in again cannot reopen an account.
 */
export function ConnectionStrip({
  connection,
  busy,
  onRetry,
}: {
  connection: Exclude<ConnectionState, "open">
  busy: boolean
  onRetry: () => void
}) {
  const words = WORDS[connection]

  return (
    <output className="flex min-h-7 flex-wrap items-center gap-x-1.5 gap-y-1 px-1.5 pb-1.5 text-xs text-muted-foreground">
      <Unplug className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="font-medium text-foreground">{words.lead}</span> {words.tail(busy)}
      </span>
      {connection === "lost" ? (
        <Button variant="ghost" size="xs" onClick={onRetry}>
          Retry now
        </Button>
      ) : null}
      {connection === "ended" ? (
        <Button
          variant="ghost"
          size="xs"
          render={<Link to="/sign-in" search={{ redirect: returnTo() }} />}
        >
          Sign in
        </Button>
      ) : null}
    </output>
  )
}
