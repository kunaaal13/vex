import { useId } from "react"

import { Globe } from "@/shared/ui/icons"

import { Input } from "./input"
import { Label } from "./label"
import { PickerPill } from "./picker-pill"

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
    <PickerPill label="Timezone" summary={value} icon={Globe} contentClassName="grid w-72 gap-2">
      <Label htmlFor={`${id}-timezone`}>Timezone</Label>
      <Input
        id={`${id}-timezone`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Asia/Kolkata"
      />
      <p className="text-xs text-muted-foreground">An IANA name, like Europe/London.</p>
    </PickerPill>
  )
}
