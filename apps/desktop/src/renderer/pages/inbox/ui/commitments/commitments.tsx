import { useQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import type { Commitment } from "@vex/core/commitments/schema"
import { errorMessage } from "@vex/core/shared/errors"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { Dialog } from "@/shared/ui/dialog"
import { ClipboardList } from "@/shared/ui/icons"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"

import { needsUser } from "../../model/commitment-labels"
import { useCommitments } from "../../model/use-commitments"
import { CommitmentChecks } from "./commitment-checks"
import { CommitmentEditor } from "./commitment-editor"
import { CommitmentHistory } from "./commitment-history"
import { CommitmentRow } from "./commitment-row"
import { CommitmentScope } from "./commitment-scope"
import { CommitmentSnooze } from "./commitment-snooze"

const inboxRoute = getRouteApi("/_authed/inbox")

/** Tracked outcomes use their own identity; marking the originating chat done never hides them. */
export function Commitments({ view }: { view: "all" | "needs" | "commitments" }) {
  const { userId, actions } = useHubActions()
  const commitments = useCommitments()
  const bots = useQuery(hubQueries.bots(userId))
  const { closed, commitment } = inboxRoute.useSearch()
  const navigate = inboxRoute.useNavigate()

  const list = commitments.data ?? null

  const error = commitments.error
    ? errorMessage(commitments.error, "Could not load commitments.")
    : null

  const selected = list?.find((item) => item.id === commitment) ?? null
  const selectedBot = bots.data?.find((candidate) => candidate.id === selected?.botId)
  const takeovers = bots.data?.filter((candidate) => candidate.kind === "bot") ?? []

  const items = (list ?? []).filter((item) => {
    if (view === "needs") return needsUser(item)

    return view === "commitments" && closed ? item.status !== "open" : item.status === "open"
  })

  function setSelected(item: Commitment | null) {
    void navigate({ search: (previous) => ({ ...previous, commitment: item?.id }) })
  }

  function setClosed(value: boolean) {
    void navigate({ search: (previous) => ({ ...previous, closed: value }) })
  }

  if (view !== "commitments" && items.length === 0 && !selected) return null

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
      {list === null ? (
        <output className="grid gap-2 px-2 text-xs text-muted-foreground">
          {error ?? <Delayed>Loading commitments…</Delayed>}
          {error ? (
            <Button variant="outline" size="sm" onClick={() => void commitments.refetch()}>
              Try again
            </Button>
          ) : null}
        </output>
      ) : null}
      {list !== null && items.length === 0 ? (
        <p className="px-2 py-4 text-md text-muted-foreground">
          {view === "commitments" && closed
            ? "No closed commitments yet."
            : "Ask a bot to track an outcome. It stays here until resolved or cancelled."}
        </p>
      ) : null}
      <ul className="grid gap-px">
        {items.map((item) => (
          <li key={item.id}>
            <CommitmentRow
              item={item}
              bot={bots.data?.find((candidate) => candidate.id === item.botId)}
              onOpen={() => setSelected(item)}
            />
          </li>
        ))}
      </ul>
      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        {selected ? (
          <CommitmentEditor
            key={selected.id}
            current={selected}
            bot={selectedBot}
            onChange={actions.changeCommitment}
            renderChecks={(props) => (
              <>
                {props.item.status === "open" ? (
                  <>
                    <CommitmentScope {...props} bots={takeovers} />
                    <CommitmentSnooze {...props} />
                  </>
                ) : null}
                <CommitmentChecks {...props} />
              </>
            )}
          >
            <CommitmentHistory
              userId={userId}
              id={selected.id}
              botName={(botId) =>
                bots.data?.find((candidate) => candidate.id === botId)?.name ?? "A removed bot"
              }
            />
          </CommitmentEditor>
        ) : null}
      </Dialog>
    </section>
  )
}
