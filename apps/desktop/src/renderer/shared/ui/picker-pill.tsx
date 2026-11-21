// A pill that opens a picker: the trigger half of every "choose a value in a popover" control
// (schedule, timezone, quiet hours, watch, branch, project, computer). One look, so the pickers
// stop re-declaring their own `PILL` strings with three heights and three max widths.

import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import type * as React from "react"

import { Button } from "@/shared/ui/button"
import { ChevronDown, type IconComponent } from "@/shared/ui/icons"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

/**
 * The pill's look, for a trigger that cannot use `PickerPill` itself (one that opens a Command
 * list in its own popover). `size="setting"` sits in forms; `"toolbar"` in the chat toolbar.
 * `data-set` on the trigger turns its ink to the foreground once a value is chosen.
 */
const pickerPillVariants = cva(
  "min-w-0 rounded-full font-normal text-muted-foreground hover:text-foreground data-set:text-foreground [&>span]:truncate",
  {
    variants: {
      size: {
        setting: "h-8 max-w-80 gap-1.5 px-3",
        toolbar: "h-7 max-w-64 shrink-0 gap-1.5 px-2.5 text-xs",
      },
    },
    defaultVariants: { size: "setting" },
  },
)

/** Props for `PickerPill`. */
type PickerPillProps = VariantProps<typeof pickerPillVariants> & {
  /** What the pill sets ("Quiet hours"). Shown until a value is chosen; always in the name. */
  label: string
  /** The chosen value in words ("Quiet 22:00–08:00"); replaces `label` in the pill once set. */
  summary?: string | undefined
  icon?: IconComponent
  disabled?: boolean
  align?: "start" | "center" | "end"
  /** Controls the popover, for a picker that closes itself on a choice. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** The popover's width and layout (`grid w-72 gap-3`). */
  contentClassName?: string
  className?: string
  /** The popover body, unchanged per picker. */
  children: React.ReactNode
}

/**
 * A ghost pill showing a picker's value, opening its popover. The accessible name reads the label
 * then the value ("Quiet hours: Quiet 22:00–08:00"), so the visible words stay in the name.
 */
function PickerPill({
  label,
  summary,
  icon: Icon,
  disabled = false,
  align = "start",
  size,
  open,
  onOpenChange,
  contentClassName,
  className,
  children,
}: PickerPillProps) {
  const name = summary ? `${label}: ${summary}` : label

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            aria-label={name}
            data-set={summary ? "" : undefined}
            className={cn(pickerPillVariants({ size }), className)}
          />
        }
      >
        {Icon ? <Icon aria-hidden="true" /> : null}
        <span>{summary ?? label}</span>
        <ChevronDown aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align={align} className={contentClassName}>
        {children}
      </PopoverContent>
    </Popover>
  )
}

export { PickerPill, pickerPillVariants, type PickerPillProps }
