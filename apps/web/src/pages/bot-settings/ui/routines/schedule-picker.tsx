import type { RoutineSchedule } from "@kriyabot/protocol/routines"
import { describeSchedule } from "@kriyabot/routines/schedule"
import { ChevronDown, Clock } from "lucide-react"

import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

import { PILL } from "./pill"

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

/** "Daily at 09:00" pill; the popover picks how often, the day and the time. */
export function SchedulePicker({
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
