import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"

import { hubQueries } from "@/shared/api/hub-queries"
import { Badge } from "@/shared/ui/badge"

/** A commitment's revisions, newest first: who changed it, when, and the note and evidence. */
export function CommitmentHistory({
  userId,
  id,
  botName,
}: {
  userId: string
  id: string
  botName: string
}) {
  const entries = useQuery(hubQueries.commitmentHistory(userId, id))

  const history = entries.data ?? null
  const error = entries.error ? errorMessage(entries.error, "Could not load history.") : null

  return (
    <section className="grid gap-3 border-t pt-4" aria-label="Commitment history">
      <h3 className="text-xs font-medium">History</h3>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {history === null && !error ? (
        <p className="text-xs text-muted-foreground">Loading history…</p>
      ) : null}
      <ol className="grid gap-3">
        {history?.map((entry) => (
          <li key={entry.seq} className="grid gap-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{entry.action}</Badge>
              <span className="text-muted-foreground">
                {entry.actor === "user" ? "You" : botName} · {new Date(entry.at).toLocaleString()}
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
