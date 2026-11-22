import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { BotRoutinesOverview } from "@vex/api/types"
import type { BotLook } from "@vex/core/bots/avatars"
import { describeSchedule } from "@vex/core/routines/schedule"
import type { Routine, RoutineOutcome } from "@vex/core/routines/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { RoutinePreview } from "@/entities/routine"
import { botKeys } from "@/shared/api/bot-keys"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useBotCommands } from "@/shared/hooks/use-bot-commands"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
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
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
import { MoreHorizontal } from "@/shared/ui/icons"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
} from "@/shared/ui/settings-panel"

import { routinesOverviewQuery } from "../api/routines-overview"

const QUIET_ACTION =
  "inline-flex min-h-6 items-center text-xs text-foreground underline decoration-foreground/25 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:focus-ring disabled:pointer-events-none disabled:opacity-64 pointer-coarse:min-h-11"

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
  const roster = useQuery(hubQueries.bots(userId))

  const state = {
    bots: overview.data ?? null,
    error: overview.error ? errorMessage(overview.error, "Could not load routines.") : null,
  }
  const visibleBots = state.bots?.filter((bot) => bot.error || (bot.routines?.length ?? 0) > 0)
  const availableBots = state.bots?.filter((bot) => !bot.error && bot.routines?.length === 0)

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <AmbientBackground dotMask="[mask-image:radial-gradient(ellipse_75%_65%_at_50%_42%,#000_30%,transparent_78%)]" />
      <div className="relative mx-auto w-full max-w-3xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <header className="mb-6 grid gap-1">
          <h1 className="font-display text-xl leading-snug font-medium text-foreground">
            Routines
          </h1>
          <p className="text-md text-muted-foreground">
            Scheduled work across your bots. Run times and results use your local time.
          </p>
        </header>
        {state.error ? (
          <div
            role="alert"
            className="mb-6 flex flex-wrap items-center gap-3 text-md text-destructive"
          >
            {state.error}
            <Button variant="outline" size="sm" onClick={() => void overview.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}
        {state.bots === null && !state.error ? (
          <output className="text-md text-muted-foreground">
            <Delayed>Loading routines…</Delayed>
          </output>
        ) : null}
        {state.bots?.length === 0 ? (
          <SettingsEmptyState>
            <p>Create a bot first, then add a routine in its settings.</p>
            <Button variant="outline" size="sm" render={<Link to="/bots/new" />}>
              New bot
            </Button>
          </SettingsEmptyState>
        ) : null}
        {visibleBots && visibleBots.length > 0 ? (
          <section aria-label="Scheduled routines" className="grid gap-3">
            {visibleBots.map((bot) => (
              <BotRoutineRows
                key={bot.botId}
                userId={userId}
                bot={bot}
                avatar={roster.data?.find((identity) => identity.id === bot.botId)?.avatar}
                reload={() => void overview.refetch()}
              />
            ))}
          </section>
        ) : null}
        {availableBots && availableBots.length > 0 ? (
          <SettingsSection
            title="Add a routine"
            description="Choose a bot to set up scheduled work."
          >
            <ul className="flex flex-wrap gap-x-4 gap-y-2">
              {availableBots.map((bot) => (
                <li key={bot.botId}>
                  <Link
                    to="/bots/$botId/settings/routines"
                    params={{ botId: bot.botId }}
                    className={QUIET_ACTION}
                  >
                    {bot.name}
                  </Link>
                </li>
              ))}
            </ul>
          </SettingsSection>
        ) : null}
      </div>
    </main>
  )
}

export function BotRoutineRows({
  userId,
  bot,
  avatar,
  reload,
}: {
  userId: string
  bot: BotRoutinesOverview
  avatar?: BotLook | undefined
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
    <>
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 text-md text-destructive"
        >
          <span>
            {bot.name}: {error}
          </span>
          <Button variant="ghost" size="sm" onClick={() => reload()}>
            Refresh
          </Button>
        </div>
      ) : null}
      {routines?.map((routine) => {
        const last = routine.runs[0]

        return (
          <SettingsCard key={routine.id} className="rounded-xl">
            <SettingsRow
              title={routine.name}
              description={
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5">
                  <Link
                    to="/bots/$botId/settings/routines"
                    params={{ botId: bot.botId }}
                    className="inline-flex items-center gap-2 text-xs leading-5 text-foreground no-underline focus-visible:focus-ring pointer-coarse:min-h-11"
                  >
                    {avatar ? <BotAvatar avatar={avatar} size={20} /> : null}
                    {bot.name}
                  </Link>
                  <span>{describeSchedule(routine.schedule)}</span>
                  <span>{routine.timezone}</span>
                </span>
              }
              control={
                <>
                  <span className="text-xs text-muted-foreground">
                    {routine.paused ? "Paused" : "Enabled"}
                  </span>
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
              className="px-4 py-3"
            >
              <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-2 sm:gap-4">
                <div className="min-w-0">
                  <dt className="text-muted-foreground">Next run</dt>
                  <dd className="mt-0.5 text-foreground tabular-nums">
                    {routine.nextAt === null ? (
                      "No scheduled run"
                    ) : (
                      <time dateTime={new Date(routine.nextAt).toISOString()}>
                        {localTime(routine.nextAt)}
                      </time>
                    )}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-muted-foreground">Last result</dt>
                  <dd className="mt-0.5 text-foreground">
                    {last ? (
                      <>
                        {OUTCOMES[last.outcome]}{" "}
                        <span className="text-muted-foreground">
                          ·{" "}
                          <time dateTime={new Date(last.at).toISOString()}>
                            {localTime(last.at)}
                          </time>
                        </span>
                      </>
                    ) : (
                      "No results yet"
                    )}
                  </dd>
                </div>
              </dl>
              {routine.pausedReason ? (
                <p className="mt-2 text-xs break-words text-warning">{routine.pausedReason}</p>
              ) : null}
              {last?.note ? (
                <p className="mt-2 text-xs break-words text-muted-foreground">{last.note}</p>
              ) : null}
              {last?.outcome === "blocked" ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Review this bot’s tool rules before enabling unattended actions.
                </p>
              ) : null}
              {last?.outcome === "failed" ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Open output for the engine or turn error.
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <button
                  type="button"
                  className={QUIET_ACTION}
                  disabled={pending !== null}
                  onClick={() => act(routine, "run")}
                >
                  Run now
                </button>
                <Link
                  to="/bots/$botId"
                  params={{ botId: bot.botId }}
                  search={{ thread: routine.threadId }}
                  className={QUIET_ACTION}
                >
                  Open output
                </Link>
                {pending === routine.id ? (
                  <output className="text-xs text-muted-foreground">Updating…</output>
                ) : null}
              </div>
            </SettingsRow>
          </SettingsCard>
        )
      })}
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
    </>
  )
}
