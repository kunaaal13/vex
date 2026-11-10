import type { Bot } from "@kriyabot/protocol/hub-socket"
import type {
  QuietHours,
  Routine,
  RoutineRun,
  RoutineSchedule,
  RoutineWatch,
} from "@kriyabot/protocol/routines"
import { SaveRoutineInput } from "@kriyabot/protocol/routines"
import { describeSchedule } from "@kriyabot/routines/schedule"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { useAgent } from "agents/react"
import { cn } from "cn"
import {
  ChevronDown,
  Clock,
  Eye,
  Globe,
  Loader2,
  MessageCircleQuestion,
  Moon,
  Play,
  Plus,
} from "lucide-react"
import { useState } from "react"

import { botQueries } from "@/shared/api/bot-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Empty, EmptyDescription } from "@/shared/ui/empty"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { RoutinePreview } from "@/shared/ui/routine-preview"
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

/** Day names keyed by their index as a string, for the weekly select's trigger label. */
const DAY_ITEMS = DAYS.map((label, index) => ({ value: String(index), label }))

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

/** A new routine's starting values: blank, or the check-in preset. */
interface Preset {
  name?: string
  prompt?: string
  schedule?: RoutineSchedule
  quietHours?: QuietHours | null
  checkIn?: boolean
}

const CHECK_IN_PRESET: Preset = {
  name: "Check-in",
  prompt:
    "Follow up on anything open from our recent chats, and remind me of anything I said I would do.",
  schedule: { kind: "every", hours: 4 },
  quietHours: { start: "22:00", end: "08:00" },
  checkIn: true,
}

type Editing = { kind: "new"; preset: Preset } | { kind: "edit"; routine: Routine } | null

/** A fresh dialog per routine (or per new-routine kind), so its form starts from the right values. */
function dialogKey(editing: Editing): string {
  if (editing === null) return "closed"

  if (editing.kind === "edit") return String(editing.routine.id)

  return `new-${editing.preset.checkIn ? "check-in" : "routine"}`
}

/** A bot's routines: prompts it runs on a schedule, each into its own chat. */
export function RoutinesCard({ userId, bot }: { userId: string; bot: Bot }) {
  const alert = useAlert()

  const agent = useAgent({ agent: "bot-agent", name: `${userId}:${bot.id}` })

  const navigate = useNavigate()

  const queryClient = useQueryClient()

  const query = botQueries.routines(userId, bot.id)

  const list = useQuery(query)

  const routines = list.data ?? null

  const [editing, setEditing] = useState<Editing>(null)

  const error = list.error ? errorMessage(list.error, "Could not load routines. Try again.") : null

  const reload = () => queryClient.invalidateQueries({ queryKey: query.queryKey })

  const command = useActionMutation({
    mutationFn: async (run: () => Promise<unknown>) => {
      await agent.ready
      await run()
      await reload()
    },
    loadingMessage: "Updating routine…",
    successMessage: "Routine updated",
    errorMessage: "Could not update routine",
  })

  async function onDelete(routine: Routine) {
    const remove = await alert.confirm({
      title: `Delete the ${routine.name} routine?`,
      description: "Its chat stays.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    act(() => agent.call("deleteRoutine", [{ id: routine.id }]))
  }

  function act(run: () => Promise<unknown>) {
    command.mutate(run)
  }

  function onRunNow(routine: Routine) {
    act(async () => {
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
        <Empty>
          <EmptyDescription>
            No routines yet. A routine runs a prompt on a schedule, like a 9am summary of your
            issues, and posts the answer in its own chat.
          </EmptyDescription>
        </Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {routines?.map((routine) => (
            <li key={routine.id} className="grid gap-2 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="grid min-w-0 gap-0.5">
                  <span className="truncate text-sm font-medium">{routine.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {describeSchedule(routine.schedule)} · {routine.timezone}
                    {routine.watch ? ` · runs when ${watchLabel(routine.watch)} changes` : ""}
                    {routine.quietHours
                      ? ` · quiet ${routine.quietHours.start}–${routine.quietHours.end}`
                      : ""}
                    {routine.checkIn ? " · check-in" : ""}
                  </span>
                </div>
                <Badge variant={routine.paused ? "outline" : "secondary"}>
                  {routine.paused ? "Paused" : `Next ${whenNext(routine.nextAt)}`}
                </Badge>
              </div>
              <ExpandableText className="text-xs text-muted-foreground">
                {routine.prompt}
              </ExpandableText>
              {routine.stopWhen ? (
                <p className="text-xs text-muted-foreground">Stops when: {routine.stopWhen}</p>
              ) : null}
              {routine.pausedReason ? (
                <p className="text-xs text-warning">{routine.pausedReason}</p>
              ) : null}
              <RecentRuns runs={routine.runs} />
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  disabled={command.isPending}
                  size="sm"
                  variant="outline"
                  onClick={() => onRunNow(routine)}
                >
                  <Play aria-hidden="true" /> Run now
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
                  Open chat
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
                  disabled={command.isPending}
                  onClick={() =>
                    act(() =>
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
                  disabled={command.isPending}
                  onClick={() => void onDelete(routine)}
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
      <span className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setEditing({ kind: "new", preset: {} })}>
          <Plus aria-hidden="true" /> New routine
        </Button>
        <Button
          variant="ghost"
          onClick={() => setEditing({ kind: "new", preset: CHECK_IN_PRESET })}
        >
          <MessageCircleQuestion aria-hidden="true" /> New check-in
        </Button>
      </span>
      <RoutineDialog
        key={dialogKey(editing)}
        editing={editing}
        onClose={() => setEditing(null)}
        onSave={async (input) => {
          await agent.ready
          await agent.call("saveRoutine", [input])
          await reload()
        }}
      />
    </div>
  )
}

/** Editable routine values, before converting watch settings and optional stop conditions. */
interface RoutineDraft {
  name: string
  prompt: string
  schedule: RoutineSchedule
  quietHours: QuietHours | null
  checkIn: boolean
  stopWhen: string
  timezone: string
  watch: WatchDraft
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

  const preset = editing?.kind === "new" ? editing.preset : {}

  const initial: RoutineDraft = {
    name: current?.name ?? preset.name ?? "",
    prompt: current?.prompt ?? preset.prompt ?? "",
    schedule: current?.schedule ?? preset.schedule ?? { kind: "daily", time: "09:00" },
    quietHours: current ? current.quietHours : (preset.quietHours ?? null),
    checkIn: current?.checkIn ?? preset.checkIn ?? false,
    stopWhen: current?.stopWhen ?? "",
    timezone: current?.timezone ?? browserTimezone(),
    watch: toDraft(current?.watch ?? null),
  }

  const save = useActionMutation({
    mutationFn: (value: RoutineDraft) =>
      onSave({
        ...(current ? { id: current.id } : {}),
        ...value,
        watch: fromDraft(value.watch),
        stopWhen: value.stopWhen.trim() || null,
      }),
    onSuccess: onClose,
    successMessage: "Routine saved",
    errorMessage: "Could not save routine",
  })

  const saving = save.isPending

  const form = useAppForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
    },
  })

  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(open) => {
        if (!open) {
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
        <form
          className="flex flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <fieldset disabled={saving}>
            <div className="grid gap-3 px-6 pt-6">
              <form.Subscribe
                selector={(state) => ({
                  schedule: state.values.schedule,
                  quietHours: state.values.quietHours,
                  timezone: state.values.timezone,
                })}
              >
                {(preview) => <RoutinePreview {...preview} />}
              </form.Subscribe>
              <form.AppField name="name" validators={{ onBlur: SaveRoutineInput.shape.name }}>
                {(field) => (
                  <field.TextField
                    label="Routine title"
                    autoComplete="off"
                    maxLength={80}
                    placeholder="Routine title"
                    required
                  />
                )}
              </form.AppField>
              <form.AppField name="prompt" validators={{ onBlur: SaveRoutineInput.shape.prompt }}>
                {(field) => (
                  <field.Textarea
                    label="Prompt"
                    placeholder="Add a prompt, e.g. summarise my open Linear issues due this week"
                    required
                    className="min-h-56"
                  />
                )}
              </form.AppField>
            </div>
            <div className="mx-6 grid gap-1 border-t pt-3">
              <form.AppField name="stopWhen">
                {(field) => (
                  <field.TextField
                    label="Stop when (optional)"
                    autoComplete="off"
                    maxLength={500}
                    placeholder="e.g. the PR is merged, or the price drops below ₹50,000"
                  />
                )}
              </form.AppField>
            </div>
            <p className="mx-6 mt-3 border-t pt-3 text-xs text-muted-foreground">
              Runs in its own chat. While you are away the bot only reads; anything that needs your
              OK is skipped.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4">
              <div className="flex flex-wrap items-center gap-1">
                <form.Field name="schedule">
                  {(field) => (
                    <SchedulePicker value={field.state.value} onChange={field.handleChange} />
                  )}
                </form.Field>
                <form.Field name="timezone">
                  {(field) => (
                    <TimezonePicker value={field.state.value} onChange={field.handleChange} />
                  )}
                </form.Field>
                <form.Field name="quietHours">
                  {(field) => (
                    <QuietPicker value={field.state.value} onChange={field.handleChange} />
                  )}
                </form.Field>
                <form.Field name="watch">
                  {(field) => (
                    <WatchPicker value={field.state.value} onChange={field.handleChange} />
                  )}
                </form.Field>
                <form.Field name="checkIn">
                  {(field) => (
                    <Button
                      type="button"
                      variant="ghost"
                      aria-pressed={field.state.value}
                      className={cn(PILL, field.state.value && "bg-accent text-foreground")}
                      onClick={() => field.handleChange(!field.state.value)}
                    >
                      <MessageCircleQuestion aria-hidden="true" />
                      {field.state.value ? "Check-in: speaks only if useful" : "Check-in"}
                    </Button>
                  )}
                </form.Field>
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
          </fieldset>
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
      <PopoverTrigger render={<Button type="button" variant="ghost" className={PILL} />}>
        <Clock aria-hidden="true" />
        {describeSchedule(value)}
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-4">
        <div className="grid gap-2">
          <Label htmlFor="routine-kind">Repeats</Label>
          <Select
            value={value.kind}
            items={KINDS}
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
              items={DAY_ITEMS}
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
        ) : null}
        {value.kind === "minutes" ? (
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
        ) : null}
        {value.kind !== "every" && value.kind !== "minutes" ? (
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
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

/** What the watch pill edits: nothing, a page, or a command (text kept per kind while switching). */
interface WatchDraft {
  kind: "none" | "url" | "command"
  url: string
  command: string
}

function toDraft(watch: RoutineWatch | null): WatchDraft {
  if (!watch) return { kind: "none", url: "", command: "" }

  return "url" in watch
    ? { kind: "url", url: watch.url, command: "" }
    : { kind: "command", url: "", command: watch.command }
}

function fromDraft(draft: WatchDraft): RoutineWatch | null {
  if (draft.kind === "url" && draft.url.trim()) return { url: draft.url.trim() }

  if (draft.kind === "command" && draft.command.trim()) return { command: draft.command.trim() }

  return null
}

/** "example.com" or "`git log -1`": a watch in a few characters. */
function watchLabel(watch: RoutineWatch): string {
  if ("command" in watch) return `\`${watch.command.slice(0, 40)}\``

  try {
    return new URL(watch.url).host
  } catch {
    return watch.url
  }
}

const WATCH_KINDS: { value: WatchDraft["kind"]; label: string }[] = [
  { value: "none", label: "Nothing (run every time)" },
  { value: "url", label: "A web page" },
  { value: "command", label: "A command's output" },
]

/** The watch pill: with a page or a command, a run happens only when it changed since the last check. */
function WatchPicker({
  value,
  onChange,
}: {
  value: WatchDraft
  onChange: (draft: WatchDraft) => void
}) {
  const watch = fromDraft(value)

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button type="button" variant="ghost" className={cn(PILL, watch && "text-foreground")} />
        }
      >
        <Eye aria-hidden="true" />
        {watch ? `Watching ${watchLabel(watch)}` : "Watch something"}
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-96 gap-3">
        <div className="grid gap-2">
          <Label htmlFor="routine-watch-kind">Run only when this changes</Label>
          <Select
            value={value.kind}
            items={WATCH_KINDS}
            onValueChange={(next) => {
              const picked = WATCH_KINDS.find((option) => option.value === next)

              if (picked) onChange({ ...value, kind: picked.value })
            }}
          >
            <SelectTrigger id="routine-watch-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WATCH_KINDS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {value.kind === "url" ? (
          <Input
            aria-label="Page URL"
            type="url"
            value={value.url}
            onChange={(event) => onChange({ ...value, url: event.target.value })}
            placeholder="https://example.com/changelog"
          />
        ) : null}
        {value.kind === "command" ? (
          <Input
            aria-label="Command"
            value={value.command}
            onChange={(event) => onChange({ ...value, command: event.target.value })}
            placeholder="git -C repo log -1 --oneline"
            className="font-mono text-xs"
          />
        ) : null}
        <p className="text-xs text-muted-foreground">
          {value.kind === "command"
            ? "Runs in your sandbox, in this bot's folder, before each scheduled run (60 s limit). The bot runs only when the output changed, and gets what changed."
            : "Each scheduled run checks first and skips the bot if nothing changed. The bot gets what changed with your prompt."}
        </p>
      </PopoverContent>
    </Popover>
  )
}

/** The quiet-hours pill: no runs between `start` and `end` (they wait until `end`). */
function QuietPicker({
  value,
  onChange,
}: {
  value: QuietHours | null
  onChange: (quiet: QuietHours | null) => void
}) {
  const quiet = value ?? { start: "22:00", end: "08:00" }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button type="button" variant="ghost" className={cn(PILL, value && "text-foreground")} />
        }
      >
        <Moon aria-hidden="true" />
        {value ? `Quiet ${value.start}–${value.end}` : "Quiet hours"}
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={value !== null}
            onChange={(event) => onChange(event.target.checked ? quiet : null)}
          />
          No runs during quiet hours
        </label>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor="quiet-start">From</Label>
            <Input
              id="quiet-start"
              type="time"
              value={quiet.start}
              disabled={value === null}
              onChange={(event) => {
                if (event.target.value) onChange({ ...quiet, start: event.target.value })
              }}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="quiet-end">Until</Label>
            <Input
              id="quiet-end"
              type="time"
              value={quiet.end}
              disabled={value === null}
              onChange={(event) => {
                if (event.target.value) onChange({ ...quiet, end: event.target.value })
              }}
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          A run due in quiet hours waits until they end.
        </p>
      </PopoverContent>
    </Popover>
  )
}

/** The timezone pill: the schedule is read on this clock. */
function TimezonePicker({ value, onChange }: { value: string; onChange: (tz: string) => void }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" variant="ghost" className={PILL} />}>
        <Globe aria-hidden="true" />
        {value}
        <ChevronDown className="opacity-60" aria-hidden="true" />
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

const OUTCOME: Record<RoutineRun["outcome"], { label: string; dot: string }> = {
  messaged: { label: "Messaged you", dot: "bg-success" },
  quiet: { label: "Nothing to report", dot: "bg-muted-foreground/50" },
  failed: { label: "Couldn't finish", dot: "bg-destructive" },
  skipped: { label: "Skipped", dot: "bg-warning" },
  unchanged: { label: "Watch unchanged", dot: "bg-muted-foreground" },
  baseline: { label: "Watch baseline saved", dot: "bg-muted-foreground" },
  blocked: { label: "Action blocked by rules", dot: "bg-warning" },
  watch_failed: { label: "Watch check failed", dot: "bg-destructive" },
}

/** The last run's outcome, and the recent runs on demand. */
function RecentRuns({ runs }: { runs: RoutineRun[] }) {
  const [last] = runs

  if (!last) return null

  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="flex cursor-pointer items-center gap-2 select-none hover:text-foreground">
        <span className={cn("size-2 rounded-full", OUTCOME[last.outcome].dot)} aria-hidden="true" />
        Last run: {OUTCOME[last.outcome].label}, {new Date(last.at).toLocaleString()}
      </summary>
      <ul className="mt-2 grid gap-1 pl-4">
        {runs.map((run) => (
          <li key={run.at} className="flex items-center gap-2">
            <span
              className={cn("size-1.5 rounded-full", OUTCOME[run.outcome].dot)}
              aria-hidden="true"
            />
            {new Date(run.at).toLocaleString()} · {OUTCOME[run.outcome].label}
            {run.note ? ` · ${run.note}` : ""}
          </li>
        ))}
      </ul>
    </details>
  )
}
