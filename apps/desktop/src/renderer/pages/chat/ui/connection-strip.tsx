import { Button } from "@/shared/ui/button"
import { Unplug } from "@/shared/ui/icons"

/**
 * The chat's socket dropped: the reply on screen stops where it was, the reconnect is already
 * running, and Retry replays the turn now instead of waiting for the next attempt.
 */
export function ConnectionStrip({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
  return (
    <output className="flex min-h-7 flex-wrap items-center gap-x-1.5 gap-y-1 px-1.5 pb-1.5 text-xs text-muted-foreground">
      <Unplug className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="font-medium text-foreground">Connection lost.</span> Reconnecting on its
        own.
        {busy
          ? " The bot may still be working, and the reply so far stays here."
          : " Nothing you wrote is lost."}
      </span>
      <Button variant="ghost" size="xs" onClick={onRetry}>
        Retry now
      </Button>
    </output>
  )
}
