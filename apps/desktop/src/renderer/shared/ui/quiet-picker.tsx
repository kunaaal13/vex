import type { QuietHours } from "@vex/core/routines/schema"
import { useId } from "react"

import { clockTime } from "@/shared/lib/clock-time"
import { Moon } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { PickerPill } from "@/shared/ui/picker-pill"

/**
 * The quiet-hours pill: nothing between `start` and `end` (it waits until `end`). `label` names
 * what is held back and `hint` what happens to it; both default to a routine's runs.
 */
export function QuietPicker({
  value,
  onChange,
  disabled = false,
  label = "No runs during quiet hours",
  hint = "A run due in quiet hours waits until they end.",
}: {
  value: QuietHours | null
  onChange: (quiet: QuietHours | null) => void
  disabled?: boolean
  label?: string
  hint?: string
}) {
  const id = useId()
  const quiet = value ?? { start: "22:00", end: "08:00" }

  return (
    <PickerPill
      label="Quiet hours"
      summary={value ? `Quiet ${clockTime(value.start)}–${clockTime(value.end)}` : undefined}
      icon={Moon}
      disabled={disabled}
      contentClassName="grid w-72 gap-3"
    >
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-primary focus-visible:focus-ring"
          checked={value !== null}
          onChange={(event) => onChange(event.target.checked ? quiet : null)}
        />
        {label}
      </label>
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-start`}>From</Label>
          <Input
            id={`${id}-start`}
            type="time"
            value={quiet.start}
            disabled={value === null}
            onChange={(event) => {
              if (event.target.value) onChange({ ...quiet, start: event.target.value })
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-end`}>Until</Label>
          <Input
            id={`${id}-end`}
            type="time"
            value={quiet.end}
            disabled={value === null}
            onChange={(event) => {
              if (event.target.value) onChange({ ...quiet, end: event.target.value })
            }}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </PickerPill>
  )
}
