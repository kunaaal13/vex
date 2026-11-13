import type { UsageLimit } from "@kriyabot/protocol/bot-socket"

import { useNow } from "@/shared/hooks/use-now"
import { Button } from "@/shared/ui/button"
import { TriangleAlert, X } from "@/shared/ui/icons"

/** "2h 15m", "40m", "under a minute": how long until `at`. */
function untilText(at: number, now: number): string {
  const minutes = Math.ceil((at - now) / 60_000)

  if (minutes <= 1) return "under a minute"

  if (minutes < 60) return `${minutes}m`

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60

  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`
}

/**
 * The chat's engine hit its plan or rate limit: when it lifts, and whether the bot carries on by
 * itself then. Docks to the top of the composer; queued messages wait until it lifts.
 */
export function UsageLimitStrip({
  limit,
  onAutoResume,
  onDismiss,
}: {
  limit: UsageLimit
  onAutoResume: (on: boolean) => void
  onDismiss: () => void
}) {
  const now = useNow(30_000)

  const time = new Date(limit.resetsAt).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })

  const when = limit.estimated
    ? `trying again in about ${untilText(limit.resetsAt, now)}`
    : `resets in ${untilText(limit.resetsAt, now)} (${time})`

  return (
    <section
      aria-label="Usage limit"
      className="flex flex-wrap items-center gap-2 rounded-t-2xl border border-b-0 border-warning/40 bg-warning/10 px-3 py-2 text-sm"
    >
      <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <span className="font-medium">{limit.engine} usage limit reached</span>
        <span className="text-muted-foreground"> · {when}</span>
      </p>
      <label className="flex cursor-pointer items-center gap-2 text-xs">
        <input
          type="checkbox"
          className="size-3.5 accent-primary"
          checked={limit.autoResume}
          onChange={(event) => onAutoResume(event.target.checked)}
        />
        Carry on at reset
      </label>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={onDismiss}
      >
        <X aria-hidden="true" />
      </Button>
    </section>
  )
}
