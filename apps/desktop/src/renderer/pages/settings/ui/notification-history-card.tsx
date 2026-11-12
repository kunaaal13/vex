import type { NotificationRecord } from "@kriyabot/protocol/notifications"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"
import { History, RefreshCw } from "lucide-react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card"

/** What happened to a notification, in words, from its enqueue decision and delivery outcomes. */
function outcome(record: NotificationRecord): { label: string; failed: boolean } {
  if (record.pending > 0) {
    return {
      label: record.decision === "deferred" ? "Held for quiet hours" : "Sending",
      failed: false,
    }
  }

  if (record.sent > 0) {
    return { label: "Sent", failed: false }
  }

  if (record.failed > 0) return { label: "Not delivered: Kriyabot was not running", failed: true }

  return { label: DECISION_LABEL[record.decision] ?? "Not needed any more", failed: false }
}

const DECISION_LABEL: Record<string, string> = {
  quiet: "Skipped: quiet hours",
  "app-open": "Skipped: app was open",
  "no-subscriptions": "Nowhere to send it",
}

/** The newest notifications and what happened to each: sent, held, skipped or failed. */
export function NotificationHistoryCard() {
  const { userId } = useHubActions()
  const history = useQuery(hubQueries.notificationHistory(userId))

  const records = history.data ?? []

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-3 text-base">
          <History className="size-4" aria-hidden="true" />
          Recent notifications
        </CardTitle>
        <CardDescription>Sent means Kriyabot on your computer received it.</CardDescription>
        <CardAction>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh recent notifications"
            disabled={history.isFetching}
            onClick={() => void history.refetch()}
          >
            <RefreshCw aria-hidden="true" />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {history.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(history.error, "Could not load recent notifications.")}
          </p>
        ) : null}
        {history.data && records.length === 0 ? (
          <p className="text-sm text-muted-foreground">No notifications yet.</p>
        ) : null}
        {records.length > 0 ? (
          <ul className="grid max-h-96 gap-3 overflow-y-auto">
            {records.map((record) => {
              const { label, failed } = outcome(record)

              return (
                <li key={record.id} className="flex items-start justify-between gap-3">
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate text-sm font-medium">{record.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(record.at).toLocaleString()}
                    </span>
                  </span>
                  <Badge variant={failed ? "destructive" : "secondary"}>{label}</Badge>
                </li>
              )
            })}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  )
}
