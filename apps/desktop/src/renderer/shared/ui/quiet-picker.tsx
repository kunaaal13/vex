import type { QuietHours } from "@vex/core/routines/schema"
import { cn } from "cn"
import { useId } from "react"

import { Button } from "@/shared/ui/button"
import { ChevronDown, Moon } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { PILL } from "@/shared/ui/setting-pill"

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
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            className={cn(PILL, value && "text-foreground")}
          />
        }
      >
        <Moon aria-hidden="true" />
        {value ? `Quiet ${value.start}–${value.end}` : "Quiet hours"}
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-3">
        <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
          <input
            type="checkbox"
            className="size-4 accent-foreground"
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
      </PopoverContent>
    </Popover>
  )
}
