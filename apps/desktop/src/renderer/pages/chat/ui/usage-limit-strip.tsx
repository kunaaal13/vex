import type { UsageLimit } from "@vex/core/engines/limit-schema"
import { useId } from "react"

import { useNow } from "@/shared/hooks/use-now"
import { Button } from "@/shared/ui/button"
import { TriangleAlert, X } from "@/shared/ui/icons"
import { Switch } from "@/shared/ui/switch"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ComposerTray } from "./composer-tray"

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
  const toggleId = useId()

  const time = new Date(limit.resetsAt).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })

  const when = limit.estimated
    ? `trying again in about ${untilText(limit.resetsAt, now)}`
    : `resets in ${untilText(limit.resetsAt, now)} (${time})`

  return (
    <ComposerTray label="Usage limit" tone="warning">
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
        <p className="min-w-0 flex-1">
          <span className="font-medium">{limit.engine} usage limit reached</span>
          <span className="text-muted-foreground"> · {when}</span>
        </p>
        <span className="flex items-center gap-2 text-muted-foreground">
          <Switch
            id={toggleId}
            className="[--thumb-size:--spacing(3.5)] sm:[--thumb-size:--spacing(3.5)]"
            checked={limit.autoResume}
            onCheckedChange={(checked) => onAutoResume(checked)}
          />
          <label htmlFor={toggleId} className="cursor-pointer">
            Carry on at reset
          </label>
        </span>
        <IconTooltip label="Dismiss">
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground hover:text-foreground"
            aria-label="Dismiss"
            onClick={onDismiss}
          >
            <X aria-hidden="true" />
          </Button>
        </IconTooltip>
      </div>
    </ComposerTray>
  )
}
