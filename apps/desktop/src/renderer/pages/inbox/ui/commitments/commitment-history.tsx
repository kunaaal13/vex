import { useQuery } from "@tanstack/react-query"
import { errorMessage } from "@vex/core/shared/errors"

import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
import { Badge } from "@/shared/ui/badge"
import { ErrorState, LoadingState } from "@/shared/ui/state-view"

import { ago } from "../../model/ago"

/** The full moment behind a relative time, in the reader's own clock. */
const MOMENT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })

/** Who made a history entry: "You", or the bot named in `bot:<id>` (the one at the time). */
function actorName(actor: string, botName: (botId: number) => string): string {
  if (actor === "user") return "You"

  return botName(Number(actor.split(":")[1]))
}

/** "just now" or "3h ago": a past moment, relative. */
function sinceText(at: number, now: number): string {
  const since = ago(at, now)

  return since === "now" ? "just now" : `${since} ago`
}

/** A commitment's revisions, newest first: who changed it, when, and the note and evidence. */
export function CommitmentHistory({
  userId,
  id,
  botName,
}: {
  userId: string
  id: string
  /** A bot's name by id; a reassigned commitment's history names more than one bot. */
  botName: (botId: number) => string
}) {
  const entries = useQuery(hubQueries.commitmentHistory(userId, id))
  const now = useNow(60_000)

  const history = entries.data ?? null

  return (
    <section className="grid gap-3 border-t pt-4" aria-label="Commitment history">
      <h3 className="text-xs font-medium">History</h3>
      {history === null && entries.error ? (
        <ErrorState
          message={errorMessage(entries.error, "Couldn't load history.")}
          onRetry={() => void entries.refetch()}
          retrying={entries.isRefetching}
          className="py-0"
        />
      ) : null}
      {history === null && !entries.error ? (
        <LoadingState className="py-0">Loading history…</LoadingState>
      ) : null}
      <ol className="grid gap-3">
        {history?.map((entry) => (
          <li key={entry.seq} className="grid gap-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{entry.action}</Badge>
              <span className="text-muted-foreground">
                {actorName(entry.actor, botName)} ·{" "}
                <time dateTime={new Date(entry.at).toISOString()} title={MOMENT.format(entry.at)}>
                  {sinceText(entry.at, now)}
                </time>
              </span>
            </div>
            <p className="whitespace-pre-wrap">{entry.snapshot.note}</p>
            {entry.snapshot.evidence ? (
              <p className="whitespace-pre-wrap text-muted-foreground">{entry.snapshot.evidence}</p>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  )
}
