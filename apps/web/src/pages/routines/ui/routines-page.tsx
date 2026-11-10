import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Routine, RoutineOutcome } from "@kriyabot/protocol/routines"
import { describeSchedule } from "@kriyabot/routines/schedule"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link } from "@tanstack/react-router"
import { useAgent } from "agents/react"
import { useCallback, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { useInterval } from "@/shared/hooks/use-interval"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { RoutinePreview } from "@/shared/ui/routine-preview"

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
  const { state } = useHub()

  return (
    <main className="mx-auto grid min-h-0 w-full max-w-5xl flex-1 content-start gap-8 overflow-y-auto p-4 md:p-8">
      <header className="grid gap-2">
        <h1 className="text-2xl font-semibold">Routines</h1>
        <p className="text-sm text-muted-foreground">
          Scheduled work across your bots. Next runs and results use your local time.
        </p>
        <p className="text-xs text-muted-foreground">
          Results refresh every 15 seconds. Background actions that need approval are blocked.
        </p>
      </header>
      {state.error ? <p role="alert">{state.error}</p> : null}
      {state.bots === null ? <output>Loading bots…</output> : null}
      {state.bots?.length === 0 ? (
        <p>Create a bot first, then add a routine in its settings.</p>
      ) : null}
      {state.bots?.map((bot) => (
        <BotRoutines key={bot.id} userId={userId} bot={bot} />
      ))}
    </main>
  )
}

function BotRoutines({ userId, bot }: { userId: string; bot: Bot }) {
  const agent = useAgent({ agent: "bot-agent", name: `${userId}:${bot.id}` })
  const [routines, setRoutines] = useState<Routine[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<number | null>(null)
  const [preview, setPreview] = useState<Routine | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      await agent.ready
      const rows = await agent.call<Routine[]>("listRoutines")

      setRoutines(rows)
      setError(null)
    } catch (cause) {
      setError(errorMessage(cause, "Could not load routines. Try refreshing."))
    }
  }, [agent])

  useEffect(() => {
    void agent.ready.then(reload)
  }, [agent, reload])
  useInterval(() => {
    if (!document.hidden && pending === null) void reload()
  }, 15_000)

  async function act(routine: Routine, action: "pause" | "resume" | "run") {
    setPending(routine.id)
    setError(null)
    setNotice(null)

    try {
      if (action === "run") {
        await agent.call("runRoutineNow", [{ id: routine.id }])
        setNotice(`${routine.name} started. Open its output to follow progress.`)
      } else {
        await agent.call("setRoutinePaused", [{ id: routine.id, paused: action === "pause" }])
        setPreview(null)
        setNotice(`${routine.name} ${action === "pause" ? "paused" : "enabled"}.`)
      }

      await reload()
    } catch (cause) {
      setError(errorMessage(cause, "Could not update the routine. Try again."))
    } finally {
      setPending(null)
    }
  }

  return (
    <section className="grid gap-3" aria-label={`${bot.name} routines`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-medium">{bot.name}</h2>
        <Link
          to="/bots/$botId/settings/routines"
          params={{ botId: bot.id }}
          className="text-sm underline underline-offset-4"
        >
          Manage routines
        </Link>
      </div>
      {error ? (
        <div role="alert" className="text-sm text-destructive">
          {error}{" "}
          <Button variant="ghost" size="sm" onClick={() => void reload()}>
            Refresh
          </Button>
        </div>
      ) : null}
      {notice ? <output className="text-sm text-muted-foreground">{notice}</output> : null}
      {routines === null && !error ? <output>Loading routines…</output> : null}
      {routines?.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No routines yet. Add one in this bot’s settings.
        </p>
      ) : null}
      <ul className="grid gap-3">
        {routines?.map((routine) => {
          const last = routine.runs[0]

          return (
            <li key={routine.id} className="grid gap-3 rounded-xl border p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="grid gap-1">
                  <h3 className="font-medium">{routine.name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {describeSchedule(routine.schedule)} · {routine.timezone}
                  </p>
                </div>
                <Badge variant={routine.paused ? "outline" : "secondary"}>
                  {routine.paused ? "Paused" : "Enabled"}
                </Badge>
              </div>
              <p className="text-sm">
                {routine.nextAt === null
                  ? "No scheduled run"
                  : `Next: ${localTime(routine.nextAt)}`}
              </p>
              {routine.pausedReason ? (
                <p className="text-sm text-warning">{routine.pausedReason}</p>
              ) : null}
              <div className="text-sm text-muted-foreground">
                {last ? (
                  <>
                    <p>
                      Last result: {OUTCOMES[last.outcome]} · {localTime(last.at)}
                    </p>
                    {last.note ? <p>{last.note}</p> : null}
                  </>
                ) : (
                  <p>No results yet</p>
                )}
                {last?.outcome === "blocked" ? (
                  <p>Review this bot’s tool rules before enabling unattended actions.</p>
                ) : null}
                {last?.outcome === "failed" ? (
                  <p>Open output for the engine or turn error.</p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending !== null}
                  onClick={() => void act(routine, "run")}
                >
                  Run now
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending !== null}
                  onClick={() => {
                    if (routine.paused) setPreview(routine)
                    else void act(routine, "pause")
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
                      params={{ botId: bot.id }}
                      search={{ thread: routine.threadId }}
                    />
                  }
                >
                  Open output
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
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
                <Button disabled={pending !== null} onClick={() => void act(preview, "resume")}>
                  Enable routine
                </Button>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  )
}
