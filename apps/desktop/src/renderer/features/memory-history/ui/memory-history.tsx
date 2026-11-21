import { type QueryKey, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { MemoryRevision, RestoreMemoryInput } from "@vex/core/memory/history-schema"
import { lineDiff } from "@vex/core/routines/watch"
import { errorMessage } from "@vex/core/utils/errors"
import { cn } from "cn"
import { type ComponentProps, useState } from "react"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { occurrenceKeys } from "@/shared/lib/occurrence-keys"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { History, RotateCcw } from "@/shared/ui/icons"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

/** Who made a change, in words: "You", "A bot", "Before history", "Vex". */
const ACTOR = new Map([
  ["user", "You"],
  ["earlier", "Before history"],
  ["system", "Vex"],
])

function actorName(actor: string): string {
  return ACTOR.get(actor) ?? (actor.startsWith("bot:") ? "A bot" : actor)
}

/** The lines a version removed and added against the one before it. */
function DiffView({ before, after }: { before: string; after: string }) {
  const diff = lineDiff(before, after)

  if (diff.added.length === 0 && diff.removed.length === 0) {
    return <p className="text-xs text-muted-foreground">No text changes.</p>
  }

  const removedKeys = occurrenceKeys(diff.removed, "r:")
  const addedKeys = occurrenceKeys(diff.added, "a:")

  return (
    <pre className="max-h-56 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
      {diff.removed.map((line, index) => (
        <span key={removedKeys[index]} className="block text-destructive">
          − {line}
        </span>
      ))}
      {diff.added.map((line, index) => (
        <span key={addedKeys[index]} className="block text-success">
          + {line}
        </span>
      ))}
    </pre>
  )
}

/**
 * Memory history: a "History" button that opens every version of the memory files, who changed
 * each (with a link to the chat a bot wrote it from), what changed, and Restore, which saves the
 * old version as a new one. `load` and `restore` reach the owner (a BotAgent, or the hub for USER.md).
 */
export function MemoryHistory({
  queryKey,
  load,
  restore,
  onRestored,
  variant = "outline",
  size = "default",
}: {
  queryKey: QueryKey
  load: () => Promise<MemoryRevision[]>
  restore: (input: RestoreMemoryInput) => Promise<void>
  onRestored: () => void
  /** How the History button looks; a section header passes a small ghost one. */
  variant?: ComponentProps<typeof Button>["variant"]
  size?: ComponentProps<typeof Button>["size"]
}) {
  const alert = useAlert()

  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(null)

  const history = useQuery({ queryKey, queryFn: load, enabled: open, staleTime: 0 })

  const restoring = useActionMutation({
    mutationFn: restore,
    onSuccess: () => {
      setSelectedId(null)
      onRestored()
      void history.refetch()
    },
    loadingMessage: "Restoring…",
    successMessage: "Version restored",
    errorMessage: "Could not restore this version",
  })

  const rows = history.data ?? []
  const entry = rows.find((row) => row.id === selectedId) ?? rows[0] ?? null

  const previous = entry
    ? rows.find((row) => row.path === entry.path && row.revision === entry.revision - 1)
    : null

  const head = entry ? rows.find((row) => row.path === entry.path) : null

  async function onRestore(target: MemoryRevision, latest: MemoryRevision) {
    const confirmed = await alert.confirm({
      title: `Restore ${target.path} as it was on ${new Date(target.at).toLocaleString()}?`,
      description: "It is saved as a new version; nothing in the history is lost.",
      confirmLabel: "Restore version",
    })

    if (!confirmed) return

    restoring.mutate({ id: target.id, expectedRevision: latest.revision })
  }

  return (
    <>
      <Button variant={variant} size={size} onClick={() => setOpen(true)}>
        <History aria-hidden="true" /> History
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Memory history</DialogTitle>
            <DialogDescription>
              Every change to memory: who made it, what changed, and where it came from. Restore
              saves an old version as a new one.
            </DialogDescription>
          </DialogHeader>
          {history.error && !history.data ? (
            <ErrorState
              message="Couldn't load the history."
              onRetry={() => void history.refetch()}
              retrying={history.isFetching}
              className="py-2"
            />
          ) : null}
          {history.isPending && !history.error ? (
            <LoadingState className="py-2">Loading history…</LoadingState>
          ) : null}
          {history.data && rows.length === 0 ? (
            <EmptyState
              title="No changes yet"
              description="Every edit from now on, yours or a bot's, shows up here."
              className="py-2"
            />
          ) : null}
          {entry ? (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
              <ol
                className="grid max-h-96 content-start gap-0.5 overflow-y-auto"
                aria-label="Versions"
              >
                {rows.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      aria-current={row.id === entry.id}
                      className={cn(
                        "grid w-full gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors outline-none hover:bg-hover focus-visible:focus-ring-inset",
                        row.id === entry.id ? "bg-secondary" : null,
                      )}
                      onClick={() => setSelectedId(row.id)}
                    >
                      <span className="flex items-center justify-between gap-2 text-xs">
                        <code className="truncate">{row.path}</code>
                        {row.body === null ? (
                          <span className="text-destructive">deleted</span>
                        ) : null}
                      </span>
                      <span className="text-2xs text-muted-foreground">
                        {actorName(row.actor)} · {new Date(row.at).toLocaleString()}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <div className="grid content-start gap-3">
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span>
                    {actorName(entry.actor)}
                    {entry.restoredFrom ? " restored an older version" : ""}
                  </span>
                  {entry.source ? (
                    <Link
                      to="/bots/$botId"
                      params={{ botId: entry.source.botId }}
                      search={{ thread: entry.source.threadId }}
                      className="rounded-sm text-link outline-none hover:underline focus-visible:focus-ring"
                    >
                      Open the chat
                    </Link>
                  ) : null}
                </p>
                {previous || entry.revision === 1 ? (
                  <DiffView before={previous?.body ?? ""} after={entry.body ?? ""} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    The version before this one is older than the history shown here.
                  </p>
                )}
                <details className="text-xs">
                  <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none focus-visible:focus-ring">
                    Whole file
                  </summary>
                  <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-muted p-3 whitespace-pre-wrap">
                    {entry.body ?? "The file was deleted."}
                  </pre>
                </details>
                {head && entry.id !== head.id ? (
                  <Button
                    className="justify-self-start"
                    disabled={restoring.isPending}
                    onClick={() => void onRestore(entry, head)}
                  >
                    <RotateCcw aria-hidden="true" /> Restore this version
                  </Button>
                ) : (
                  <p className="text-xs text-muted-foreground">This is the current version.</p>
                )}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}
