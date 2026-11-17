import type { RoutineSchedule } from "@vex/core/protocol/routines"
import { cronError } from "@vex/core/routines/cron"
import { describeSchedule } from "@vex/core/routines/schedule"
import { cn } from "cn"
import { useId } from "react"

import { ChevronDown, Clock } from "@/shared/ui/icons"

import { Button } from "./button"
import { Input } from "./input"
import { Label } from "./label"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select"
import { PILL } from "./setting-pill"

type Kind = RoutineSchedule["kind"]

const KINDS: { value: Kind; label: string }[] = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Once a week" },
  { value: "monthly", label: "Once a month" },
  { value: "every", label: "Every few hours" },
  { value: "minutes", label: "Every few minutes" },
  { value: "once", label: "Once, on a date" },
  { value: "cron", label: "Custom (cron)" },
]

/** The cron a custom schedule starts from: the picked time, every day. */
function startingCron(time: string): string {
  const [hour = "9", minute = "0"] = time.split(":")

  return `${Number(minute)} ${Number(hour)} * * *`
}

/** Tomorrow on this device's clock, as YYYY-MM-DD: where a one-off starts. */
const tomorrow = () => new Date(Date.now() + 24 * 60 * 60_000).toLocaleDateString("en-CA")

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

/** Day names keyed by their index as a string, for the weekly select's trigger label. */
const DAY_ITEMS = DAYS.map((label, index) => ({ value: String(index), label }))

/**
 * "Daily at 09:00" pill; the popover picks how often, the day and the time. `hourly` leaves out
 * "Every few minutes" and one-offs, for schedules that check repeatedly at most once an hour.
 */
export function SchedulePicker({
  value,
  onChange,
  hourly = false,
}: {
  value: RoutineSchedule
  onChange: (schedule: RoutineSchedule) => void
  hourly?: boolean
}) {
  const id = useId()

  const kinds = hourly
    ? KINDS.filter((option) => option.value !== "minutes" && option.value !== "once")
    : KINDS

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

      case "monthly": {
        onChange({ kind, day: value.kind === "monthly" ? value.day : 1, time })
        break
      }

      case "once": {
        onChange({ kind, date: value.kind === "once" ? value.date : tomorrow(), time })
        break
      }

      case "cron": {
        onChange({ kind, expression: startingCron(time) })
        break
      }

      case "daily":
      case "weekdays": {
        onChange({ kind, time })
        break
      }
    }
  }

  const invalid = value.kind === "cron" ? cronError(value.expression) : null

  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" variant="ghost" className={PILL} />}>
        <Clock aria-hidden="true" />
        {describeSchedule(value)}
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-4">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-kind`}>Repeats</Label>
          <Select
            value={value.kind}
            items={kinds}
            onValueChange={(next) => {
              const picked = kinds.find((option) => option.value === next)

              if (picked) setKind(picked.value)
            }}
          >
            <SelectTrigger id={`${id}-kind`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {kinds.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {value.kind === "weekly" ? (
          <div className="grid gap-2">
            <Label htmlFor={`${id}-day`}>On</Label>
            <Select
              value={String(value.day)}
              items={DAY_ITEMS}
              onValueChange={(day) => onChange({ ...value, day: Number(day) })}
            >
              <SelectTrigger id={`${id}-day`} className="w-full">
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
        {value.kind === "monthly" ? (
          <div className="grid gap-2">
            <Label htmlFor={`${id}-month-day`}>
              On day (1 to 31; short months use their last day)
            </Label>
            <Input
              id={`${id}-month-day`}
              type="number"
              min={1}
              max={31}
              value={value.day}
              onChange={(event) =>
                onChange({
                  ...value,
                  day: Math.min(31, Math.max(1, Number(event.target.value) || 1)),
                })
              }
            />
          </div>
        ) : null}
        {value.kind === "once" ? (
          <div className="grid gap-2">
            <Label htmlFor={`${id}-date`}>On</Label>
            <Input
              id={`${id}-date`}
              type="date"
              value={value.date}
              onChange={(event) => {
                const next = event.target.value

                if (next) onChange({ ...value, date: next })
              }}
            />
          </div>
        ) : null}
        {value.kind === "every" ? (
          <div className="grid gap-2">
            <Label htmlFor={`${id}-hours`}>Every (hours)</Label>
            <Input
              id={`${id}-hours`}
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
            <Label htmlFor={`${id}-minutes`}>Every (minutes, 5 to 55)</Label>
            <Input
              id={`${id}-minutes`}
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
        {value.kind === "cron" ? (
          <div className="grid gap-2">
            <Label htmlFor={`${id}-cron`}>Cron expression</Label>
            <Input
              id={`${id}-cron`}
              value={value.expression}
              spellCheck={false}
              autoCapitalize="off"
              className="font-mono"
              aria-invalid={invalid !== null}
              aria-describedby={`${id}-cron-hint`}
              onChange={(event) => onChange({ kind: "cron", expression: event.target.value })}
            />
            <p
              id={`${id}-cron-hint`}
              className={cn("text-xs", invalid ? "text-destructive" : "text-muted-foreground")}
            >
              {invalid ??
                "minute hour day-of-month month day-of-week, e.g. 30 9 * * 1-5 for weekdays at 09:30"}
            </p>
          </div>
        ) : null}
        {value.kind !== "every" && value.kind !== "minutes" && value.kind !== "cron" ? (
          <div className="grid gap-2">
            <Label htmlFor={`${id}-time`}>At</Label>
            <Input
              id={`${id}-time`}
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
