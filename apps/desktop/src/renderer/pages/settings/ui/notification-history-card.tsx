import { useQuery } from "@tanstack/react-query"
import type { NotificationRecord } from "@vex/core/notify/schema"
import { errorMessage } from "@vex/core/utils/errors"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
import { Badge } from "@/shared/ui/badge"
import { IconButton } from "@/shared/ui/icon-button"
import { ChevronRight, RefreshCw } from "@/shared/ui/icons"
import { SettingsCard, SettingsRow } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

import { exactTime, timeAgo } from "../model/relative-time"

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
  const now = useNow(60_000)

  const records = history.data ?? []

  return (
    <details className="group not-first:mt-6">
      <summary className="flex min-h-7 cursor-pointer list-none items-center gap-1 text-sm font-medium text-foreground outline-none hover:text-foreground focus-visible:focus-ring">
        Recent notifications
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 text-muted-foreground transition-[rotate] group-open:rotate-90 motion-reduce:transition-none"
        />
      </summary>
      <div className="grid gap-2 pt-2">
        <div className="flex justify-end">
          <IconButton
            label="Refresh recent notifications"
            disabled={history.isFetching}
            onClick={() => void history.refetch()}
          >
            <RefreshCw />
          </IconButton>
        </div>
        {!history.data && history.isError ? (
          <ErrorState
            message="Couldn't load recent notifications."
            onRetry={() => void history.refetch()}
            retrying={history.isFetching}
          />
        ) : null}
        {!history.data && !history.isError ? (
          <LoadingState>Loading recent notifications…</LoadingState>
        ) : null}
        {history.data && records.length === 0 ? (
          <EmptyState
            title="No notifications yet"
            description="They show up here after your bots send one."
          />
        ) : null}
        {records.length > 0 ? (
          <SettingsCard className="max-h-96 overflow-y-auto">
            <ul className="divide-y divide-border">
              {records.map((record) => (
                <li key={record.id}>
                  <SettingsRow
                    title={record.title}
                    status={
                      <time
                        dateTime={new Date(record.at).toISOString()}
                        title={exactTime(record.at)}
                        className="tabular-nums"
                      >
                        {timeAgo(record.at, now)}
                      </time>
                    }
                    control={<Badge variant="secondary">{outcome(record)}</Badge>}
                  />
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
