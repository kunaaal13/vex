import { ChevronDown, Globe } from "lucide-react"

import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

import { PILL } from "./pill"

/** The timezone pill: the schedule is read on this clock. */
export function TimezonePicker({
  value,
  onChange,
}: {
  value: string
  onChange: (tz: string) => void
}) {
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
