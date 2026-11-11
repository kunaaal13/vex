import type { QuietHours } from "@kriyabot/protocol/routines"
import { cn } from "cn"
import { ChevronDown, Moon } from "lucide-react"

import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { PILL } from "@/shared/ui/setting-pill"

/** The quiet-hours pill: no runs between `start` and `end` (they wait until `end`). */
export function QuietPicker({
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
