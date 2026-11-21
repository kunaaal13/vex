import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Commitment, CommitmentCheck } from "@vex/core/commitments/schema"
import type { RoutineSchedule } from "@vex/core/routines/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { useId } from "react"

import { scheduleText } from "@/entities/routine"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Play } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { SchedulePicker } from "@/shared/ui/schedule-picker"
import { ErrorState } from "@/shared/ui/state-view"
import { Switch } from "@/shared/ui/switch"
import { Textarea } from "@/shared/ui/textarea"
import { TimezonePicker } from "@/shared/ui/timezone-picker"

/** What a check's outcome says, for its history row. */
const OUTCOME_LABEL: Record<NonNullable<CommitmentCheck["outcome"]>, string> = {
  unchanged: "No change",
  progress: "Progress",
  needs_you: "Needs you",
  resolved: "Resolved",
  failed: "Failed",
}

/** A check's badge: running, outdated (the commitment changed meanwhile), skipped, or its outcome. */
function checkLabel(check: CommitmentCheck): string {
  if (check.state === "running") return "Running"

  if (check.state === "superseded") return "Outdated"

  if (check.state === "skipped") return "Skipped"

  return OUTCOME_LABEL[check.outcome ?? "failed"]
}

/** The schedule a new check setup starts from. */
const DEFAULT_SCHEDULE: RoutineSchedule = { kind: "daily", time: "09:00" }

const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

/** One line on where checks stand: paused (and why), next check, or manual only. */
function CheckStatus({ item }: { item: Commitment }) {
  if (item.checksPaused) {
    return (
      <p className="text-xs text-warning">
        Checks paused{item.pausedReason ? `: ${item.pausedReason}` : "."}
      </p>
    )
  }

  if (item.nextCheckAt !== null) {
    return (
      <p className="text-xs text-muted-foreground">
        {item.schedule ? scheduleText(item.schedule) : ""} · next check {when(item.nextCheckAt)}
      </p>
    )
  }

  return (
    <p className="text-xs text-muted-foreground">
      {item.checkPrompt ? "Checked only when you press Check now." : "No checks set up yet."}
    </p>
  )
}

/**
 * Commitment checks: what the bot checks, on which schedule (or only on Check now), pausing, and
 * the checks so far. Saving starts a new revision; `onSaved` rebases the editor onto it.
 */
export function CommitmentChecks({
  item,
  stale,
  onSaved,
}: {
  item: Commitment
  stale: boolean
  onSaved: (item: Commitment) => void
}) {
  const { userId, actions } = useHubActions()
  const checks = useQuery(hubQueries.commitmentChecks(userId, item.id))
  const id = useId()

  const save = useActionMutation({
    mutationFn: actions.setCommitmentChecks,
    onSuccess: onSaved,
    loadingMessage: "Saving checks…",
    successMessage: "Checks saved",
    errorMessage: "Could not save checks",
  })

  const run = useActionMutation({
    mutationFn: actions.checkCommitmentNow,
    successMessage: "Checking now",
    errorMessage: "Could not start a check",
  })

  const form = useAppForm({
    defaultValues: {
      checkPrompt: item.checkPrompt,
      scheduled: item.schedule !== null,
      schedule: item.schedule ?? DEFAULT_SCHEDULE,
      timezone: item.timezone,
      paused: item.checksPaused,
      confirmResolve: item.confirmResolve,
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        id: item.id,
        revision: item.revision,
        checkPrompt: value.checkPrompt.trim(),
        schedule: value.scheduled ? value.schedule : null,
        timezone: value.timezone.trim(),
        paused: value.paused,
        confirmResolve: value.confirmResolve,
      })
    },
  })

  const open = item.status === "open"
  const busy = save.isPending || stale || !open
  const running = (checks.data ?? []).some((check) => check.state === "running")

  return (
    <section className="grid gap-3 border-t pt-4" aria-label="Checks">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium">Checks</h3>
        <Button
          size="sm"
          variant="outline"
          disabled={!open || stale || !item.checkPrompt || running || run.isPending}
          onClick={() => run.mutate({ id: item.id, revision: item.revision })}
        >
          <Play aria-hidden="true" /> {running ? "Checking…" : "Check now"}
        </Button>
      </div>
      <CheckStatus item={item} />
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void form.handleSubmit().catch(() => undefined)
        }}
      >
        <form.Field name="checkPrompt">
          {(field) => (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-prompt`}>What the bot checks</Label>
              <Textarea
                id={`${id}-prompt`}
                value={field.state.value}
                maxLength={4000}
                disabled={busy}
                placeholder="Where to look and what counts as progress, e.g. the refund line on the card statement"
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <p className="text-2xs text-muted-foreground">
                Checks only read and report what they find; they never change anything.
              </p>
            </div>
          )}
        </form.Field>
        <div className="flex flex-wrap items-center gap-2">
          <form.Field name="scheduled">
            {(field) => (
              <Label className="flex items-center gap-2 text-xs font-normal">
                <Switch
                  checked={field.state.value}
                  disabled={busy}
                  onCheckedChange={field.handleChange}
                />
                On a schedule
              </Label>
            )}
          </form.Field>
          <form.Subscribe selector={(state) => state.values.scheduled}>
            {(scheduled) =>
              scheduled ? (
                <>
                  <form.Field name="schedule">
                    {(field) => (
                      <SchedulePicker
                        value={field.state.value}
                        onChange={field.handleChange}
                        hourly
                      />
                    )}
                  </form.Field>
                  <form.Field name="timezone">
                    {(field) => (
                      <TimezonePicker value={field.state.value} onChange={field.handleChange} />
                    )}
                  </form.Field>
                </>
              ) : null
            }
          </form.Subscribe>
        </div>
        <form.Field name="paused">
          {(field) => (
            <Label className="flex items-center gap-2 text-xs font-normal">
              <Switch
                checked={field.state.value}
                disabled={busy}
                onCheckedChange={field.handleChange}
              />
              Pause checks
            </Label>
          )}
        </form.Field>
        <form.Field name="confirmResolve">
          {(field) => (
            <Label className="flex items-center gap-2 text-xs font-normal">
              <Switch
                checked={field.state.value}
                disabled={busy}
                onCheckedChange={field.handleChange}
              />
              Ask me before closing: when the bot finds it done, it waits for you to resolve it
            </Label>
          )}
        </form.Field>
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          className="justify-self-start"
          disabled={busy}
        >
          Save checks
        </Button>
      </form>
      <CheckHistory
        checks={checks.data ?? null}
        error={checks.error}
        retrying={checks.isRefetching}
        onRetry={() => void checks.refetch()}
        botId={item.botId}
      />
    </section>
  )
}

/** The checks so far, newest first, each with its outcome, note and a link to its chat. */
function CheckHistory({
  checks,
  error,
  retrying,
  onRetry,
  botId,
}: {
  checks: readonly CommitmentCheck[] | null
  error: Error | null
  retrying: boolean
  onRetry: () => void
  botId: number
}) {
  if (error) {
    return (
      <ErrorState
        message={errorMessage(error, "Couldn't load checks.")}
        onRetry={onRetry}
        retrying={retrying}
        className="py-0"
      />
    )
  }

  if (!checks || checks.length === 0) return null

  return (
    <ol className="grid gap-2" aria-label="Recent checks">
      {checks.map((check) => (
        <li key={check.id} className="grid gap-1 rounded-lg bg-muted px-3 py-2 text-xs">
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={check.outcome === "failed" ? "destructive" : "secondary"}>
              {checkLabel(check)}
            </Badge>
            <span className="text-muted-foreground">{when(check.startedAt)}</span>
            {check.threadId !== null ? (
              <Link
                to="/bots/$botId"
                params={{ botId }}
                search={{ thread: check.threadId }}
                className="text-link hover:underline"
              >
                Open chat
              </Link>
            ) : null}
          </span>
          {check.note ? <span className="text-foreground">{check.note}</span> : null}
          {check.evidence ? (
            <span className="text-muted-foreground">Evidence: {check.evidence}</span>
          ) : null}
        </li>
      ))}
    </ol>
  )
}
