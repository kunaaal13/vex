import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Routine, RoutineSchedule } from "@kriyabot/protocol/routines"
import { describeSchedule } from "@kriyabot/routines/schedule"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link, useNavigate } from "@tanstack/react-router"
import { useAgent } from "agents/react"
import { cn } from "cn"
import { ChevronDown, Clock, Eye, Globe, Loader2, Play, Plus } from "lucide-react"
import { type FormEvent, useCallback, useEffect, useState } from "react"

import { formText } from "@/shared/lib/form-data"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

type Kind = RoutineSchedule["kind"]

const KINDS: { value: Kind; label: string }[] = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Once a week" },
  { value: "every", label: "Every few hours" },
  { value: "minutes", label: "Every few minutes" },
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
                    {routine.watch ? ` · runs when ${new URL(routine.watch.url).host} changes` : ""}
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
  const [schedule, setSchedule] = useState<RoutineSchedule>(
    current?.schedule ?? { kind: "daily", time: "09:00" },
  )
  const [timezone, setTimezone] = useState(current?.timezone ?? browserTimezone())
  const [watchUrl, setWatchUrl] = useState(current?.watch?.url ?? "")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    setSaving(true)
    setError(null)

    try {
      await onSave({
        ...(current ? { id: current.id } : {}),
        name: formText(form, "name"),
        prompt: formText(form, "prompt"),
        schedule,
        timezone,
        watch: watchUrl.trim() ? { url: watchUrl.trim() } : null,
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
      <DialogContent className="gap-0 p-0 sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>{current ? `Edit ${current.name}` : "New routine"}</DialogTitle>
          <DialogDescription>
            The bot runs the prompt on schedule in this routine's own chat.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col" onSubmit={(event) => void onSubmit(event)}>
          <div className="grid gap-3 px-6 pt-6">
            <input
              name="name"
              aria-label="Routine title"
              maxLength={80}
              defaultValue={current?.name}
              placeholder="Routine title"
              required
              className="bg-transparent text-xl font-medium outline-none placeholder:text-muted-foreground/60"
            />
            <textarea
              name="prompt"
              aria-label="Prompt"
              defaultValue={current?.prompt}
              placeholder="Add a prompt, e.g. summarise my open Linear issues due this week"
              required
              className="min-h-56 resize-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground/60"
            />
          </div>
          <p className="mx-6 border-t pt-3 text-xs text-muted-foreground">
            Runs in its own chat. While you are away the bot only reads; anything that needs your OK
            is skipped.
          </p>
          {error ? (
            <p className="mx-6 mt-2 text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4">
            <div className="flex flex-wrap items-center gap-1">
              <SchedulePicker value={schedule} onChange={setSchedule} />
              <TimezonePicker value={timezone} onChange={setTimezone} />
              <WatchPicker value={watchUrl} onChange={setWatchUrl} />
            </div>
            <div className="ml-auto flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                {current ? "Save" : "Create"}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const PILL = "h-8 gap-1.5 rounded-full px-3 text-muted-foreground hover:text-foreground"

/** "Daily at 09:00" pill; the popover picks how often, the day and the time. */
function SchedulePicker({
  value,
  onChange,
}: {
  value: RoutineSchedule
  onChange: (schedule: RoutineSchedule) => void
}) {
  const time = "time" in value ? value.time : "09:00"

  function setKind(kind: Kind) {
    switch (kind) {
      case "every": {
        onChange({ kind, hours: value.kind === "every" ? value.hours : 4 })
        break
      }

      case "minutes": {
        onChange({ kind, minutes: value.kind === "minutes" ? value.minutes : 15 })
        break
      }

      case "weekly": {
        onChange({ kind, day: value.kind === "weekly" ? value.day : 1, time })
        break
      }

      case "daily":
      case "weekdays": {
        onChange({ kind, time })
        break
      }
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" className={PILL}>
          <Clock aria-hidden="true" />
          {describeSchedule(value)}
          <ChevronDown className="opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-4">
        <div className="grid gap-2">
          <Label htmlFor="routine-kind">Repeats</Label>
          <Select
            value={value.kind}
            onValueChange={(next) => {
              const picked = KINDS.find((option) => option.value === next)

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
        {value.kind === "weekly" ? (
          <div className="grid gap-2">
            <Label htmlFor="routine-day">On</Label>
            <Select
              value={String(value.day)}
              onValueChange={(day) => onChange({ ...value, day: Number(day) })}
            >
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
        {value.kind === "every" ? (
          <div className="grid gap-2">
            <Label htmlFor="routine-hours">Every (hours)</Label>
            <Input
              id="routine-hours"
              type="number"
              min={1}
              max={24}
              value={value.hours}
              onChange={(event) =>
                onChange({
                  kind: "every",
                  hours: Math.min(24, Math.max(1, Number(event.target.value) || 1)),
                })
              }
            />
          </div>
        ) : value.kind === "minutes" ? (
          <div className="grid gap-2">
            <Label htmlFor="routine-minutes">Every (minutes, 5 to 55)</Label>
            <Input
              id="routine-minutes"
              type="number"
              min={5}
              max={55}
              step={5}
              value={value.minutes}
              onChange={(event) =>
                onChange({
                  kind: "minutes",
                  minutes: Math.min(55, Math.max(5, Number(event.target.value) || 5)),
                })
              }
            />
          </div>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="routine-time">At</Label>
            <Input
              id="routine-time"
              type="time"
              value={time}
              onChange={(event) => {
                const next = event.target.value

                if (next) onChange({ ...value, time: next })
              }}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** The watch pill: with a URL, a run happens only when that page changed since the last check. */
function WatchPicker({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const host = (() => {
    try {
      return value ? new URL(value).host : null
    } catch {
      return null
    }
  })()

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" className={cn(PILL, host && "text-foreground")}>
          <Eye aria-hidden="true" />
          {host ? `Watching ${host}` : "Watch a page"}
          <ChevronDown className="opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-80 gap-2">
        <Label htmlFor="routine-watch">Run only when this page changes</Label>
        <Input
          id="routine-watch"
          type="url"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="https://example.com/changelog"
        />
        <p className="text-xs text-muted-foreground">
          Each scheduled run checks the page first and skips the bot if nothing changed. The bot
          gets what changed with your prompt. Leave empty to run every time.
        </p>
      </PopoverContent>
    </Popover>
  )
}

/** The timezone pill: the schedule is read on this clock. */
function TimezonePicker({ value, onChange }: { value: string; onChange: (tz: string) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" className={PILL}>
          <Globe aria-hidden="true" />
          {value}
          <ChevronDown className="opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-2">
        <Label htmlFor="routine-timezone">Timezone</Label>
        <Input
          id="routine-timezone"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Asia/Kolkata"
        />
        <p className="text-xs text-muted-foreground">An IANA name, like Europe/London.</p>
      </PopoverContent>
    </Popover>
  )
}
