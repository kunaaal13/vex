import { type UseQueryResult, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { BotRoutinesOverview } from "@vex/api/types"
import type { Routine, RoutineOutcome } from "@vex/core/routines/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { foreignZone, fullTime, RoutinePreview, runTime, scheduleText } from "@/entities/routine"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { ChevronRight, MoreHorizontal } from "@/shared/ui/icons"
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader } from "@/shared/ui/page-header"
import {
  SettingsCard,
  SettingsList,
  SettingsRow,
  SettingsSection,
} from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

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

/** Cross-bot overview of schedules, results and controls; each bot remains the owner of its routines. */
export function RoutinesPage({ userId }: { userId: string }) {
  const overview = useQuery(routinesOverviewQuery(userId))

  const bots = overview.data ?? null
  const visibleBots = bots?.filter((bot) => bot.error || (bot.routines?.length ?? 0) > 0) ?? []
  const availableBots = bots?.filter((bot) => !bot.error && bot.routines?.length === 0) ?? []

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageBody>
        <PageHeader
          title="Routines"
          description="Scheduled work across your bots. Next runs and results use your local time."
        />
        <RoutinesBody
          overview={overview}
          bots={bots}
          visibleBots={visibleBots}
          availableBots={availableBots}
          userId={userId}
        />
      </PageBody>
    </main>
  )
}

/** The page's body by read state: loading, failed, no bots, or the routines per bot. */
function RoutinesBody({
  overview,
  bots,
  visibleBots,
  availableBots,
  userId,
}: {
  overview: UseQueryResult<BotRoutinesOverview[]>
  bots: BotRoutinesOverview[] | null
  visibleBots: BotRoutinesOverview[]
  availableBots: BotRoutinesOverview[]
  userId: string
}) {
  if (bots === null && overview.error) {
    return (
      <ErrorState
        message={errorMessage(overview.error, "Couldn't load routines.")}
        onRetry={() => void overview.refetch()}
        retrying={overview.isRefetching}
      />
    )
  }

  if (bots === null) return <LoadingState>Loading routines…</LoadingState>

  if (bots.length === 0) {
    return (
      <EmptyState
        title="No bots yet"
        description="A routine runs a bot on a schedule. Make a bot first, then add a routine to it."
        action={
          <Button variant="outline" size="sm" render={<Link to="/bots/new" />}>
            New bot
          </Button>
        }
      />
    )
  }

  return (
    <>
      {overview.error ? (
        <ErrorState
          message="Couldn't refresh routines. Showing the last loaded list."
          onRetry={() => void overview.refetch()}
          retrying={overview.isRefetching}
          className="pt-0"
        />
      ) : null}
      {visibleBots.length === 0 ? (
        <EmptyState
          title="No routines yet"
          description="A routine runs a bot on a schedule, like a morning check-in or a watch on a page."
          className="pt-0"
        />
      ) : null}
      {visibleBots.map((bot) => (
        <BotRoutines
          key={bot.botId}
          userId={userId}
          bot={bot}
          reload={() => void overview.refetch()}
        />
      ))}
      {availableBots.length > 0 ? <AddRoutine bots={availableBots} /> : null}
    </>
  )
}

/** Bots with no routine yet, each a row that opens its routine settings. */
function AddRoutine({ bots }: { bots: BotRoutinesOverview[] }) {
  return (
    <SettingsSection title="Add a routine" description="Pick a bot to add a routine to.">
      <SettingsList>
        {bots.map((bot) => (
          <li key={bot.botId}>
            <Link
              to="/bots/$botId/settings/routines"
              params={{ botId: bot.botId }}
              className="flex min-h-12 items-center justify-between gap-3 px-4 py-3 text-md font-medium text-foreground transition-colors hover:bg-hover focus-visible:focus-ring-inset"
            >
              <span className="min-w-0 truncate" title={bot.name}>
                {bot.name}
              </span>
              <span className="flex shrink-0 items-center gap-1 font-normal text-muted-foreground">
                Add a routine
                <ChevronRight aria-hidden="true" className="size-4" />
              </span>
            </Link>
          </li>
        ))}
      </SettingsList>
    </SettingsSection>
  )
}

/** A routine's schedule line: when it runs, the zone only when it is not the reader's, the next run. */
function scheduleLine(routine: Routine): string {
  const zone = foreignZone(routine.timezone)
  const next = routine.nextAt === null ? "No scheduled run" : `Next: ${runTime(routine.nextAt)}`

  return [scheduleText(routine.schedule), zone, next].filter(Boolean).join(" · ")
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
      {error ? <ErrorState message={error} onRetry={reload} className="py-2" /> : null}
      {routines && routines.length > 0 ? (
        <SettingsCard>
          {routines.map((routine) => {
            const last = routine.runs[0]

            return (
              <SettingsRow
                key={routine.id}
                title={routine.name}
                description={scheduleLine(routine)}
                status={
                  <>
                    {routine.pausedReason ? (
                      <p className="text-warning-text">{routine.pausedReason}</p>
                    ) : null}
                    {last ? (
                      <p>
                        Last result: {OUTCOMES[last.outcome]} ·{" "}
                        <time dateTime={new Date(last.at).toISOString()} title={fullTime(last.at)}>
                          {runTime(last.at)}
                        </time>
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
                  <>
                    <Badge variant={routine.paused ? "outline" : "secondary"}>
                      {routine.paused ? "Paused" : "Enabled"}
                    </Badge>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${routine.name}`}
                          />
                        }
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem
                          disabled={pending !== null}
                          onSelect={() => act(routine, "run")}
                        >
                          Run now
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={pending !== null}
                          onSelect={() => {
                            if (routine.paused) setPreview(routine)
                            else act(routine, "pause")
                          }}
                        >
                          {routine.paused ? "Enable…" : "Pause"}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setPreview(routine)}>
                          Preview schedule
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={!last}
                          render={
                            <Link
                              to="/bots/$botId"
                              params={{ botId: bot.botId }}
                              search={{ thread: routine.threadId }}
                            />
                          }
                        >
                          Open output
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                }
              />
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
