import { useQuery } from "@tanstack/react-query"
import type { NotificationRecord } from "@vex/core/notify/schema"
import { errorMessage } from "@vex/core/shared/errors"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { ChevronRight, RefreshCw } from "@/shared/ui/icons"
import { SettingsCard, SettingsEmptyState } from "@/shared/ui/settings-panel"
import { IconTooltip } from "@/shared/ui/tooltip"

/** What happened to a notification, in words, from its enqueue decision and delivery outcomes. */
function outcome(record: NotificationRecord): string {
  if (record.pending > 0) return record.decision === "deferred" ? "Held for quiet hours" : "Sending"

  if (record.sent > 0) return "Sent"

  if (record.failed > 0) return "Not delivered: Vex was not running"

  return DECISION_LABEL.get(record.decision) ?? "Not needed any more"
}

const DECISION_LABEL = new Map([
  ["quiet", "Skipped: quiet hours"],
  ["app-open", "Skipped: app was open"],
  ["no-subscriptions", "Nowhere to send it"],
])

/** The newest notifications and what happened to each: sent, held, skipped or failed. */
export function NotificationHistoryCard() {
  const { userId } = useHubActions()
  const history = useQuery(hubQueries.notificationHistory(userId))

  const records = history.data ?? []

  return (
    <details className="group not-first:mt-6">
      <summary className="flex min-h-7 cursor-pointer list-none items-center gap-1 text-sm font-medium text-foreground outline-none hover:text-foreground focus-visible:focus-ring">
        Recent notifications
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 text-muted-foreground transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
        />
      </summary>
      <div className="grid gap-2 pt-2">
        <div className="flex justify-end">
          <IconTooltip label="Refresh">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh recent notifications"
              disabled={history.isFetching}
              onClick={() => void history.refetch()}
            >
              <RefreshCw aria-hidden="true" />
            </Button>
          </IconTooltip>
        </div>
        {history.error ? (
          <p role="alert" className="px-1 text-xs text-destructive">
            {errorMessage(history.error, "Could not load recent notifications.")}
          </p>
        ) : null}
        {history.data && records.length === 0 ? (
          <SettingsEmptyState>No notifications yet.</SettingsEmptyState>
        ) : null}
        {records.length > 0 ? (
          <SettingsCard className="max-h-96 overflow-y-auto overscroll-contain">
            <ul className="divide-y divide-border">
              {records.map((record) => (
                <li
                  key={record.id}
                  className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5"
                >
                  <span className="grid min-w-0 gap-0.5">
                    <span className="text-md font-medium break-words">{record.title}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {new Date(record.at).toLocaleString()}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">{outcome(record)}</span>
                </li>
              ))}
            </ul>
          </SettingsCard>
        ) : null}
        {records.length > 0 ? (
          <p className="px-1 text-xs text-muted-foreground">
            Sent means Vex on your computer received it.
          </p>
        ) : null}
      </div>
    </details>
  )
}
