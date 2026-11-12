// Synara's status dot and chip (synara apps/web/src/components/ui/status-chip.tsx), plus a
// tone map for Kriyabot's pipeline states so every surface colours a status the same way.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import type * as React from "react"

/** Status tones, each a text colour that the dot and the pill tint follow. */
type StatusTone = "neutral" | "running" | "success" | "failure" | "warning" | "info"

const TONE_CLASS: Record<StatusTone, string> = {
  neutral: "text-status-neutral",
  running: "text-info-foreground",
  success: "text-status-success",
  failure: "text-status-failure",
  warning: "text-warning",
  info: "text-info-foreground",
}

const PILL_TINT_CLASS: Record<StatusTone, string> = {
  neutral: "bg-status-neutral/10",
  running: "bg-info/10",
  success: "bg-status-success/10",
  failure: "bg-status-failure/10",
  warning: "bg-warning/10",
  info: "bg-info/10",
}

/** The 6px status dot. Colour comes from `className` (`bg-*`) or the text colour. */
function StatusDot({
  pulse = false,
  className,
  ...props
}: React.ComponentProps<"span"> & { pulse?: boolean }) {
  return (
    <span
      data-slot="status-dot"
      className={cn(
        "size-1.5 shrink-0 rounded-full bg-current",
        pulse ? "animate-pulse motion-reduce:animate-none" : null,
        className,
      )}
      {...props}
    />
  )
}

const statusChipVariants = cva("flex items-center gap-1.5", {
  variants: {
    variant: {
      /** Tinted capsule that names what an agent is doing. */
      pill: "h-5.5 shrink-0 rounded-full px-2 text-2xs font-medium",
      /** Bare dot and text for dense meta rows; the label truncates. */
      inline: "min-w-0 text-xs [&>span:last-child]:truncate",
    },
  },
  defaultVariants: { variant: "inline" },
})

/** Dot plus label for a run, routine or bot state. `pulse` marks live work. */
function StatusChip({
  variant,
  tone = "neutral",
  pulse = false,
  className,
  children,
}: VariantProps<typeof statusChipVariants> & {
  tone?: StatusTone
  pulse?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <span
      data-slot="status-chip"
      className={cn(
        statusChipVariants({ variant }),
        TONE_CLASS[tone],
        variant === "pill" ? PILL_TINT_CLASS[tone] : null,
        className,
      )}
    >
      <StatusDot aria-hidden="true" pulse={pulse} />
      <span>{children}</span>
    </span>
  )
}

export { StatusChip, StatusDot, statusChipVariants, type StatusTone }
