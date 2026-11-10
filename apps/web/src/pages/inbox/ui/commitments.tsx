import type {
  ChangeCommitmentInput,
  Commitment,
  CommitmentEvent,
} from "@kriyabot/protocol/commitments"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link } from "@tanstack/react-router"
import { Check, ChevronRight, CircleCheck, ClipboardList, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Label } from "@/shared/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { Textarea } from "@/shared/ui/textarea"

const WAITING = {
  bot: "Bot is following up",
  user: "Needs you",
  external: "Waiting on someone else",
}

/** Tracked outcomes use their own identity; marking the originating chat done never hides them. */
export function Commitments({ view }: { view: "all" | "needs" | "commitments" }) {
  const { state, actions } = useHub()
  const [closed, setClosed] = useState(false)
  const [selected, setSelected] = useState<Commitment | null>(null)
  const items = (state.commitments ?? []).filter((item) => {
    if (view === "needs") return item.status === "open" && item.waitingOn === "user"

    return view === "commitments" && closed ? item.status !== "open" : item.status === "open"
  })

  return (
    <section className="grid gap-2" aria-label="Commitments">
      <div className="flex items-center justify-between gap-2 px-2">
        <h2 className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ClipboardList className="size-3.5" aria-hidden="true" />
          {view === "needs" ? "Commitments that need you" : "Commitments"}
          <span className="tabular-nums">{items.length}</span>
        </h2>
        {view === "commitments" ? (
          <SegmentedControl
            aria-label="Commitment status"
            value={closed ? "closed" : "open"}
            onValueChange={(value) => setClosed(value === "closed")}
          >
            <SegmentedControlItem value="open">Open</SegmentedControlItem>
            <SegmentedControlItem value="closed">Closed</SegmentedControlItem>
          </SegmentedControl>
        ) : null}
      </div>
      {state.commitments === null ? (
        <output className="grid gap-2 px-2 text-xs text-muted-foreground">
          {state.error ?? "Loading commitments…"}
          {state.error ? (
            <Button variant="outline" size="sm" onClick={() => void actions.refresh()}>
              Try again
            </Button>
          ) : null}
        </output>
      ) : null}
      {state.commitments !== null && items.length === 0 ? (
        <p className="px-2 py-4 text-xs text-muted-foreground">
          {view === "commitments" && closed
            ? "No closed commitments yet."
            : "Ask a bot to track an outcome. It stays here until resolved or cancelled."}
        </p>
      ) : null}
      <ul className="grid gap-px">
        {items.map((item) => {
          const bot = state.bots?.find((candidate) => candidate.id === item.botId)

          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => setSelected(item)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none"
              >
                {bot ? (
                  <BotAvatar avatar={bot.avatar} size={32} />
                ) : (
                  <ClipboardList className="size-8 text-muted-foreground" aria-hidden="true" />
                )}
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-md font-medium">{item.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {bot?.name ?? "Bot removed"} · {item.note}
                  </span>
                </span>
                <span className="shrink-0 text-2xs text-muted-foreground">
                  {item.status === "open" ? WAITING[item.waitingOn] : item.status}
                </span>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </button>
            </li>
          )
        })}
      </ul>
      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        {selected ? (
          <CommitmentDetail
            key={`${selected.id}:${selected.revision}`}
            item={selected}
            onSaved={setSelected}
          />
        ) : null}
      </Dialog>
    </section>
  )
}

function CommitmentDetail({
  item,
  onSaved,
}: {
  item: Commitment
  onSaved: (item: Commitment) => void
}) {
  const { state, actions } = useHub()
  const alert = useAlert()
  const { commitmentHistory: loadHistory } = actions
  const [note, setNote] = useState(item.note)
  const [evidence, setEvidence] = useState(item.evidence)
  const [waitingOn, setWaitingOn] = useState(item.waitingOn)
  const [history, setHistory] = useState<CommitmentEvent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const current = state.commitments?.find((candidate) => candidate.id === item.id)
  const stale = current && current.revision !== item.revision
  const bot = state.bots?.find((candidate) => candidate.id === item.botId)

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const entries = await loadHistory(item.id)

        if (active) setHistory(entries)
      } catch (cause) {
        if (active) setError(errorMessage(cause, "Could not load history."))
      }
    }

    void load()

    return () => {
      active = false
    }
  }, [loadHistory, item.id])

  async function change(action: ChangeCommitmentInput["action"]) {
    if (action === "cancel") {
      const confirmed = await alert.confirm({
        title: "Cancel tracking?",
        description:
          "This outcome will no longer be open. Its history stays available, and you can reopen it.",
        confirmLabel: "Cancel tracking",
      })

      if (!confirmed) return
    }

    setBusy(true)
    setError(null)

    try {
      const updated = await actions.changeCommitment({
        id: item.id,
        revision: item.revision,
        action,
        note,
        evidence,
        waitingOn,
      })

      onSaved(updated)
    } catch (cause) {
      setError(errorMessage(cause, "Could not update this commitment."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{item.title}</DialogTitle>
        <DialogDescription>
          {bot?.name ?? "Responsible bot was removed"} · {item.status}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="grid gap-1 text-md">
          <p className="font-medium">Finished when</p>
          <p className="whitespace-pre-wrap text-muted-foreground">{item.condition}</p>
        </div>
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          Tracked in your Inbox. Automatic checks and scheduled reminders are not enabled yet.
        </p>
        {bot ? (
          <Link
            to="/bots/$botId"
            params={{ botId: item.botId }}
            search={{ thread: item.threadId }}
            className="text-xs underline underline-offset-4"
          >
            Open original chat
          </Link>
        ) : null}
        {stale ? (
          <output className="grid gap-2 text-xs text-warning">
            This commitment changed. Your draft has not been saved.
            <Button variant="outline" size="sm" onClick={() => onSaved(current)}>
              Load latest version
            </Button>
          </output>
        ) : null}
        <div className="grid gap-2">
          <Label htmlFor="commitment-note">Latest update</Label>
          <Textarea
            id="commitment-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={2000}
            rows={3}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="commitment-evidence">Evidence or source (optional)</Label>
          <Textarea
            id="commitment-evidence"
            value={evidence}
            onChange={(event) => setEvidence(event.target.value)}
            maxLength={2000}
            rows={2}
            placeholder="What confirms the outcome? Include a source or reference."
          />
        </div>
        {item.status === "open" ? (
          <SegmentedControl
            aria-label="Waiting on"
            value={waitingOn}
            onValueChange={(value) => {
              if (value === "bot" || value === "user" || value === "external") setWaitingOn(value)
            }}
          >
            <SegmentedControlItem value="bot">Bot</SegmentedControlItem>
            <SegmentedControlItem value="user">You</SegmentedControlItem>
            <SegmentedControlItem value="external">Someone else</SegmentedControlItem>
          </SegmentedControl>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {item.status === "open" ? (
            <>
              <Button
                size="sm"
                disabled={busy || !!stale || !note.trim()}
                onClick={() => void change("update")}
              >
                {busy ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Check aria-hidden="true" />
                )}
                Save update
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !!stale || !note.trim()}
                onClick={() => void change("resolve")}
              >
                <CircleCheck aria-hidden="true" />
                Resolve
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || !!stale || !note.trim()}
                onClick={() => void change("cancel")}
              >
                Cancel tracking
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              disabled={busy || !!stale || !note.trim() || !bot}
              onClick={() => void change("reopen")}
            >
              Reopen
            </Button>
          )}
        </div>
        <section className="grid gap-3 border-t pt-4" aria-label="Commitment history">
          <h3 className="text-xs font-medium">History</h3>
          {history === null ? (
            <p className="text-xs text-muted-foreground">Loading history…</p>
          ) : null}
          <ol className="grid gap-3">
            {history?.map((entry) => (
              <li key={entry.seq} className="grid gap-1 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{entry.action}</Badge>
                  <span className="text-muted-foreground">
                    {entry.actor === "user" ? "You" : (bot?.name ?? "Bot")} ·{" "}
                    {new Date(entry.at).toLocaleString()}
                  </span>
                </div>
                <p className="whitespace-pre-wrap">{entry.snapshot.note}</p>
                {entry.snapshot.evidence ? (
                  <p className="whitespace-pre-wrap text-muted-foreground">
                    {entry.snapshot.evidence}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </DialogContent>
  )
}
