import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Routine, RoutineSchedule } from "@kriyabot/protocol/routines"
import { describeSchedule } from "@kriyabot/routines/schedule"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link, useNavigate } from "@tanstack/react-router"
import { useAgent } from "agents/react"
import { Loader2, Play, Plus } from "lucide-react"
import { type FormEvent, useCallback, useEffect, useState } from "react"

import { formText } from "@/shared/lib/form-data"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { Textarea } from "@/shared/ui/textarea"

type Kind = RoutineSchedule["kind"]

const KINDS: { value: Kind; label: string }[] = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Once a week" },
  { value: "every", label: "Every few hours" },
]

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** "Tomorrow 09:00", "Mon 08:00": when the next run is, in the viewer's own time. */
function whenNext(at: number | null): string {
  if (at === null) return "Paused"

  return new Date(at).toLocaleString(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}

type Editing = { kind: "new" } | { kind: "edit"; routine: Routine } | null

/** A bot's routines: prompts it runs on a schedule, each into its own chat. */
export function RoutinesCard({ userId, bot }: { userId: string; bot: Bot }) {
  const agent = useAgent({ agent: "bot-agent", name: `${userId}:${bot.id}` })
  const navigate = useNavigate()
  const [routines, setRoutines] = useState<Routine[] | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setRoutines(await agent.call<Routine[]>("listRoutines"))
  }, [agent])

  useEffect(() => {
    void agent.ready.then(() => agent.call<Routine[]>("listRoutines")).then(setRoutines)
  }, [agent])

  async function act(run: () => Promise<unknown>) {
    setError(null)

    try {
      await run()
      await reload()
    } catch (cause) {
      setError(errorMessage(cause, "Something went wrong"))
    }
  }

  async function onRunNow(routine: Routine) {
    await act(async () => {
      const { threadId } = await agent.call<{ threadId: number }>("runRoutineNow", [
        { id: routine.id },
      ])

      await navigate({
        to: "/bots/$botId",
        params: { botId: bot.id },
        search: { thread: threadId },
      })
    })
  }

  return (
    <div className="grid gap-3">
      {routines?.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No routines yet. A routine runs a prompt on a schedule, like a 9am summary of your issues,
          and posts the answer in its own chat.
        </p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {routines?.map((routine) => (
            <li key={routine.id} className="grid gap-2 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="grid min-w-0 gap-0.5">
                  <span className="truncate text-sm font-medium">{routine.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {describeSchedule(routine.schedule)} · {routine.timezone}
                  </span>
                </div>
                <Badge variant={routine.paused ? "outline" : "secondary"}>
                  {routine.paused ? "Paused" : `Next ${whenNext(routine.nextAt)}`}
                </Badge>
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground">{routine.prompt}</p>
              <div className="flex flex-wrap items-center gap-1">
                <Button size="sm" variant="outline" onClick={() => void onRunNow(routine)}>
                  <Play aria-hidden="true" /> Run now
                </Button>
                <Button size="sm" variant="ghost" asChild>
                  <Link
                    to="/bots/$botId"
                    params={{ botId: bot.id }}
                    search={{ thread: routine.threadId }}
                  >
                    Open chat
                  </Link>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditing({ kind: "edit", routine })}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void act(() =>
                      agent.call("setRoutinePaused", [{ id: routine.id, paused: !routine.paused }]),
                    )
                  }
                >
                  {routine.paused ? "Resume" : "Pause"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => {
                    if (window.confirm(`Delete the ${routine.name} routine? Its chat stays.`)) {
                      void act(() => agent.call("deleteRoutine", [{ id: routine.id }]))
                    }
                  }}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button
        variant="outline"
        className="justify-self-start"
        onClick={() => setEditing({ kind: "new" })}
      >
        <Plus aria-hidden="true" /> New routine
      </Button>
      <RoutineDialog
        key={editing?.kind === "edit" ? editing.routine.id : (editing?.kind ?? "closed")}
        editing={editing}
        onClose={() => setEditing(null)}
        onSave={async (input) => {
          await agent.call("saveRoutine", [input])
          await reload()
        }}
      />
    </div>
  )
}

function RoutineDialog({
  editing,
  onClose,
  onSave,
}: {
  editing: Editing
  onClose: () => void
  onSave: (input: unknown) => Promise<void>
}) {
  const current = editing?.kind === "edit" ? editing.routine : null
  const [kind, setKind] = useState<Kind>(current?.schedule.kind ?? "daily")
  const [day, setDay] = useState(current?.schedule.kind === "weekly" ? current.schedule.day : 1)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const time = current && "time" in current.schedule ? current.schedule.time : "09:00"
  const hours = current?.schedule.kind === "every" ? current.schedule.hours : 4

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)
    const at = formText(form, "time")
    const schedule: RoutineSchedule =
      kind === "every"
        ? { kind, hours: Number(formText(form, "hours")) }
        : kind === "weekly"
          ? { kind, day, time: at }
          : { kind, time: at }

    setSaving(true)
    setError(null)

    try {
      await onSave({
        ...(current ? { id: current.id } : {}),
        name: formText(form, "name"),
        prompt: formText(form, "prompt"),
        schedule,
        timezone: formText(form, "timezone"),
      })
      onClose()
    } catch (cause) {
      setError(errorMessage(cause, "Could not save the routine"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null)
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{current ? `Edit ${current.name}` : "New routine"}</DialogTitle>
          <DialogDescription>
            The bot runs the prompt on schedule in this routine's own chat. While you are away it
            only reads; anything that would need your OK is skipped.
          </DialogDescription>
        </DialogHeader>
        <form
          key={current?.id ?? "new"}
          className="grid gap-4"
          onSubmit={(event) => void onSubmit(event)}
        >
          <div className="grid gap-2">
            <Label htmlFor="routine-name">Name</Label>
            <Input
              id="routine-name"
              name="name"
              maxLength={80}
              defaultValue={current?.name}
              placeholder="Morning summary"
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="routine-prompt">Prompt</Label>
            <Textarea
              id="routine-prompt"
              name="prompt"
              rows={4}
              defaultValue={current?.prompt}
              placeholder="Summarise my open Linear issues due this week, most urgent first."
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="routine-kind">Repeats</Label>
              <Select
                value={kind}
                onValueChange={(value) => {
                  const picked = KINDS.find((option) => option.value === value)

                  if (picked) setKind(picked.value)
                }}
              >
                <SelectTrigger id="routine-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {KINDS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {kind === "every" ? (
              <div className="grid gap-2">
                <Label htmlFor="routine-hours">Every (hours)</Label>
                <Input
                  id="routine-hours"
                  name="hours"
                  type="number"
                  min={1}
                  max={24}
                  defaultValue={hours}
                  required
                />
              </div>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="routine-time">At</Label>
                <Input id="routine-time" name="time" type="time" defaultValue={time} required />
              </div>
            )}
          </div>
          {kind === "weekly" ? (
            <div className="grid gap-2">
              <Label htmlFor="routine-day">On</Label>
              <Select value={String(day)} onValueChange={(value) => setDay(Number(value))}>
                <SelectTrigger id="routine-day" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DAYS.map((name, index) => (
                    <SelectItem key={name} value={String(index)}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="grid gap-2">
            <Label htmlFor="routine-timezone">Timezone</Label>
            <Input
              id="routine-timezone"
              name="timezone"
              defaultValue={current?.timezone ?? browserTimezone()}
              required
            />
          </div>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              Save routine
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
