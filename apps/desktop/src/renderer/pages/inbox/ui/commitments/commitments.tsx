import { useQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import type { Commitment } from "@vex/core/commitments/schema"
import { errorMessage } from "@vex/core/shared/errors"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Dialog } from "@/shared/ui/dialog"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SectionHeading, SettingsCard } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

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
    <section className="grid gap-2.5" aria-label="Commitments">
      <SectionHeading
        title={view === "needs" ? "Commitments that need you" : "Commitments"}
        count={list === null ? undefined : items.length}
        action={
          view === "commitments" ? (
            <SegmentedControl
              aria-label="Commitment status"
              value={closed ? "closed" : "open"}
              onValueChange={(value) => setClosed(value === "closed")}
            >
              <SegmentedControlItem value="open">Open</SegmentedControlItem>
              <SegmentedControlItem value="closed">Closed</SegmentedControlItem>
            </SegmentedControl>
          ) : null
        }
      />
      {list === null && commitments.error ? (
        <ErrorState
          message={errorMessage(commitments.error, "Couldn't load commitments.")}
          onRetry={() => void commitments.refetch()}
          retrying={commitments.isRefetching}
          className="py-2"
        />
      ) : null}
      {list === null && !commitments.error ? (
        <LoadingState className="py-2">Loading commitments…</LoadingState>
      ) : null}
      {list !== null && items.length === 0 ? (
        <CommitmentsEmpty closed={view === "commitments" && closed} />
      ) : null}
      {items.length > 0 ? (
        <SettingsCard>
          <ul className="grid gap-px p-1">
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
        </SettingsCard>
      ) : null}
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

/** An empty commitments list: what fills it, or that none have closed yet. */
function CommitmentsEmpty({ closed }: { closed: boolean }) {
  if (closed) return <EmptyState title="No closed commitments yet" className="py-2" />

  return (
    <EmptyState
      title="No open commitments"
      description="Ask a bot to keep track of something. It stays here until it's resolved or cancelled."
      className="py-2"
    />
  )
}
