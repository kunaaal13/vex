import type { BotRoutinesOverview } from "@kriyabot/api/types"
import type { Routine, RoutineOutcome } from "@kriyabot/protocol/routines"
import { describeSchedule } from "@kriyabot/routines/schedule"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"

import { RoutinePreview } from "@/entities/routine"
import { botKeys } from "@/shared/api/bot-keys"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useBotCommands } from "@/shared/hooks/use-bot-commands"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { PageHeader } from "@/shared/ui/page-header"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
} from "@/shared/ui/settings-panel"

import { routinesOverviewQuery } from "../api/routines-overview"

const OUTCOMES: Record<RoutineOutcome, string> = {
  messaged: "Reply posted",
  quiet: "Nothing to report",
  failed: "Turn failed",
  skipped: "Skipped",
  unchanged: "Watch unchanged",
  baseline: "Watch baseline saved",
  blocked: "Action blocked by rules",
  watch_failed: "Watch check failed",
}

function localTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
}

/** Cross-bot overview of schedules, results and controls; each bot remains the owner of its routines. */
export function RoutinesPage({ userId }: { userId: string }) {
  const overview = useQuery(routinesOverviewQuery(userId))

  const state = {
    bots: overview.data ?? null,
    error: overview.error ? errorMessage(overview.error, "Could not load routines.") : null,
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <PageHeader
          title="Routines"
          description="Scheduled work across your bots. Next runs and results use your local time."
        />
        {state.error ? (
          <p role="alert" className="mb-6 text-md text-destructive">
            {state.error}
          </p>
        ) : null}
        {state.bots === null ? (
          <output className="text-md text-muted-foreground">Loading bots…</output>
        ) : null}
        {state.bots?.length === 0 ? (
          <SettingsEmptyState>
            <p>Create a bot first, then add a routine in its settings.</p>
            <Button variant="outline" size="sm" render={<Link to="/bots/new" />}>
              New bot
            </Button>
          </SettingsEmptyState>
        ) : null}
        <div>
          {state.bots?.map((bot) => (
            <BotRoutines
              key={bot.botId}
              userId={userId}
              bot={bot}
              reload={() => void overview.refetch()}
            />
          ))}
        </div>
      </div>
    </main>
  )
}

function BotRoutines({
  userId,
  bot,
  reload,
}: {
  userId: string
  bot: BotRoutinesOverview
  reload: () => void
}) {
  const agent = useBotCommands(bot.botId)
  const queryClient = useQueryClient()

  const command = useActionMutation({
    mutationFn: async ({
      routine,
      action,
    }: {
      routine: Routine
      action: "pause" | "resume" | "run"
    }) => {
      if (action === "run") {
        await agent.call("runRoutineNow", [{ id: routine.id }])
      } else {
        await agent.call("setRoutinePaused", [{ id: routine.id, paused: action === "pause" }])
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: routinesOverviewQuery(userId).queryKey }),
        queryClient.invalidateQueries({
          queryKey: botKeys.resource(userId, bot.botId, "routines"),
        }),
      ])

      if (action === "run") return `${routine.name} started. Open its output to follow progress.`

      return `${routine.name} ${action === "pause" ? "paused" : "enabled"}.`
    },
    onSuccess: () => setPreview(null),
    loadingMessage: "Updating routine…",
    successMessage: (message) => message,
    errorMessage: "Could not update routine",
  })

  const [preview, setPreview] = useState<Routine | null>(null)

  const { routines, error } = bot
  const pending = command.isPending ? command.variables.routine.id : null

  const act = (routine: Routine, action: "pause" | "resume" | "run") =>
    command.mutate({ routine, action })

  return (
    <SettingsSection
      title={bot.name}
      action={
        <Button
          variant="ghost"
          size="xs"
          render={<Link to="/bots/$botId/settings/routines" params={{ botId: bot.botId }} />}
        >
          Manage
        </Button>
      }
    >
      {error ? (
        <div role="alert" className="flex items-center gap-2 px-1 text-md text-destructive">
          {error}
          <Button variant="ghost" size="sm" onClick={() => reload()}>
            Refresh
          </Button>
        </div>
      ) : null}
      {routines?.length === 0 ? (
        <SettingsEmptyState>No routines yet. Add one in this bot’s settings.</SettingsEmptyState>
      ) : null}
      {routines && routines.length > 0 ? (
        <SettingsCard>
          {routines.map((routine) => {
            const last = routine.runs[0]

            return (
              <SettingsRow
                key={routine.id}
                title={routine.name}
                description={`${describeSchedule(routine.schedule)} · ${routine.timezone} · ${
                  routine.nextAt === null
                    ? "No scheduled run"
                    : `Next: ${localTime(routine.nextAt)}`
                }`}
                status={
                  <>
                    {routine.pausedReason ? (
                      <p className="text-warning">{routine.pausedReason}</p>
                    ) : null}
                    {last ? (
                      <p>
                        Last result: {OUTCOMES[last.outcome]} · {localTime(last.at)}
                      </p>
                    ) : (
                      <p>No results yet</p>
                    )}
                    {last?.note ? <p>{last.note}</p> : null}
                    {last?.outcome === "blocked" ? (
                      <p>Review this bot’s tool rules before enabling unattended actions.</p>
                    ) : null}
                    {last?.outcome === "failed" ? (
                      <p>Open output for the engine or turn error.</p>
                    ) : null}
                  </>
                }
                control={
                  <Badge variant={routine.paused ? "outline" : "secondary"}>
                    {routine.paused ? "Paused" : "Enabled"}
                  </Badge>
                }
              >
                <div className="-ml-2 flex flex-wrap gap-1 pt-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending !== null}
                    onClick={() => act(routine, "run")}
                  >
                    Run now
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending !== null}
                    onClick={() => {
                      if (routine.paused) setPreview(routine)
                      else act(routine, "pause")
                    }}
                  >
                    {routine.paused ? "Enable…" : "Pause"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setPreview(routine)}>
                    Preview schedule
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    render={
                      <Link
                        to="/bots/$botId"
                        params={{ botId: bot.botId }}
                        search={{ thread: routine.threadId }}
                      />
                    }
                  >
                    Open output
                  </Button>
                </div>
              </SettingsRow>
            )
          })}
        </SettingsCard>
      ) : null}
      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{preview?.name}</DialogTitle>
            <DialogDescription>
              Check the schedule before enabling automated work.
            </DialogDescription>
          </DialogHeader>
          {preview ? (
            <>
              <RoutinePreview
                schedule={preview.schedule}
                quietHours={preview.quietHours}
                timezone={preview.timezone}
                nextAt={preview.nextAt}
              />
              {preview.paused ? (
                <Button disabled={pending !== null} onClick={() => act(preview, "resume")}>
                  Enable routine
                </Button>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </SettingsSection>
  )
}
