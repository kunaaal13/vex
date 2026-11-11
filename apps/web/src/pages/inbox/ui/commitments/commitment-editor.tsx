import type { ChangeCommitmentInput, Commitment } from "@kriyabot/protocol/commitments"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { Link } from "@tanstack/react-router"
import { type ReactNode, useState } from "react"

import { Button } from "@/shared/ui/button"
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog"

import { CommitmentForm } from "./commitment-form"

/** What the checks section gets: the pinned revision, whether it is stale, and how to rebase. */
export interface ChecksSlot {
  item: Commitment
  stale: boolean
  onSaved: (item: Commitment) => void
}

/**
 * Pins an edit baseline until Save or Load latest; broadcasts never overwrite an unsaved draft.
 * `current` is the commitment as the live list has it now; `children` (its history) goes last.
 */
export function CommitmentEditor({
  current,
  bot,
  onChange,
  renderChecks,
  children,
}: {
  current: Commitment
  bot: Bot | undefined
  onChange: (input: ChangeCommitmentInput) => Promise<Commitment>
  /** The checks section for the pinned revision; it rebases the editor when it saves. */
  renderChecks?: (props: ChecksSlot) => ReactNode
  children?: ReactNode
}) {
  const [baseline, setBaseline] = useState(current)

  return (
    <CommitmentDetail
      key={`${baseline.id}:${baseline.revision}`}
      item={baseline}
      latest={current}
      bot={bot}
      onChange={onChange}
      onRebase={setBaseline}
      renderChecks={renderChecks}
    >
      {children}
    </CommitmentDetail>
  )
}

/** One revision of a commitment: what it tracks, its latest note, the change form and history. */
function CommitmentDetail({
  item,
  latest,
  bot,
  onChange,
  onRebase,
  renderChecks,
  children,
}: {
  item: Commitment
  latest: Commitment
  bot: Bot | undefined
  onChange: (input: ChangeCommitmentInput) => Promise<Commitment>
  onRebase: (item: Commitment) => void
  renderChecks?: ((props: ChecksSlot) => ReactNode) | undefined
  children?: ReactNode
}) {
  const stale = latest.revision !== item.revision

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
        {item.status === "open" && item.resolveProposed ? (
          <p className="grid gap-1 rounded-lg bg-success/10 px-3 py-2 text-xs">
            <span className="font-medium">
              {bot?.name ?? "The bot"} found this done and is waiting for you to confirm.
            </span>
            {item.evidence ? (
              <span className="text-muted-foreground">Evidence: {item.evidence}</span>
            ) : null}
            <span className="text-muted-foreground">
              Resolve to close it, or save an update to keep it open.
            </span>
          </p>
        ) : null}
        {item.note ? (
          <div className="grid gap-1 text-md">
            <p className="font-medium">Latest update</p>
            <p className="whitespace-pre-wrap text-muted-foreground">{item.note}</p>
          </div>
        ) : null}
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
            <Button variant="outline" size="sm" onClick={() => onRebase(latest)}>
              Load latest version
            </Button>
          </output>
        ) : null}
        <CommitmentForm item={item} stale={stale} onChange={onChange} onSaved={onRebase} />
        {renderChecks?.({ item, stale, onSaved: onRebase })}
        {children}
      </div>
    </DialogContent>
  )
}
