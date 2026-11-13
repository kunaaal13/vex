import { useId } from "react"

import { ChevronDown, Globe } from "@/shared/ui/icons"

import { Button } from "./button"
import { Input } from "./input"
import { Label } from "./label"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { PILL } from "./setting-pill"

/** The timezone pill: the schedule is read on this clock. */
export function TimezonePicker({
  value,
  onChange,
}: {
  value: string
  onChange: (tz: string) => void
}) {
  const id = useId()

  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" variant="ghost" className={PILL} />}>
        <Globe aria-hidden="true" />
        {value}
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-2">
        <Label htmlFor={`${id}-timezone`}>Timezone</Label>
        <Input
          id={`${id}-timezone`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Asia/Kolkata"
        />
        <p className="text-xs text-muted-foreground">An IANA name, like Europe/London.</p>
      </PopoverContent>
    </Popover>
  )
}
