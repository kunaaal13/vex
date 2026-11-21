// Status dot and chip, plus one tone map for Vex's pipeline states, so every surface colours a
// status the same way: live work ("Working", "Running") is always `running`, the info hue, never
// green on one surface and blue on the next. Colour is never the only cue: a chip carries words,
// and a bare dot takes a `label` that screen readers hear.

import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import type * as React from "react"

/** Status tones. `running` is live work; `success` is finished work that went well. */
type StatusTone = "neutral" | "running" | "success" | "failure" | "warning" | "info"

/** How one tone draws: its ink for words, the fill for a dot or badge, and a chip's tint. */
interface ToneLook {
  text: string
  fill: string
  tint: string
}

/** The one tone map. Spend `STATUS_TONE[tone].fill` for a hand-drawn badge or dot. */
const STATUS_TONE = {
  neutral: { text: "text-status-neutral", fill: "bg-status-neutral", tint: "bg-secondary" },
  running: { text: "text-info", fill: "bg-info", tint: "bg-info-tint" },
  success: { text: "text-status-success", fill: "bg-status-success", tint: "bg-success-tint" },
  failure: { text: "text-status-failure", fill: "bg-status-failure", tint: "bg-destructive-tint" },
  warning: { text: "text-warning-text", fill: "bg-warning", tint: "bg-warning-tint" },
  info: { text: "text-info", fill: "bg-info", tint: "bg-info-tint" },
} satisfies Record<StatusTone, ToneLook>

/**
 * The 6px status dot. `tone` picks its fill; without one it follows the text colour. Pass
 * `label` when the dot stands alone, so the state is announced, not only coloured.
 */
function StatusDot({
  tone,
  label,
  pulse = false,
  className,
  ...props
}: Omit<React.ComponentProps<"span">, "children"> & {
  tone?: StatusTone
  /** The state in words, for a dot with no visible label beside it. */
  label?: string
  /** Marks live work; still under reduced motion. */
  pulse?: boolean
}) {
  const dot = (
    <span
      data-slot="status-dot"
      aria-hidden="true"
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full",
        tone ? STATUS_TONE[tone].fill : "bg-current",
        pulse ? "animate-pulse motion-reduce:animate-none" : null,
        className,
      )}
      {...props}
    />
  )

  if (!label) return dot

  return (
    <>
      {dot}
      <span className="sr-only">{label}</span>
    </>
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
        STATUS_TONE[tone].text,
        variant === "pill" ? STATUS_TONE[tone].tint : null,
        className,
      )}
    >
      <StatusDot pulse={pulse} />
      <span>{children}</span>
    </span>
  )
}

export { STATUS_TONE, StatusChip, StatusDot, statusChipVariants, type StatusTone, type ToneLook }
