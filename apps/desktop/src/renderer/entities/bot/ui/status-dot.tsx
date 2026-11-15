import type { BotStatus } from "@vex/chat/inbox"
import { cn } from "cn"

/** How one bot state shows on its avatar: the words for it and the dot's colour. */
interface StatusLook {
  label: string
  dot: string
}

const STATUS = {
  waiting: { label: "Waiting on you", dot: "bg-warning" },
  working: { label: "Working", dot: "border border-success bg-sidebar" },
  unread: { label: "New reply", dot: "bg-info" },
  failed: { label: "Reply failed", dot: "bg-destructive" },
} satisfies Record<NonNullable<BotStatus> | "failed", StatusLook>

/**
 * A bot's state on its avatar. The dot also communicates activity when motion is reduced.
 * `className` sets the ring colour to match the surface it sits on.
 */
export function StatusDot({
  status,
  className,
}: {
  status: BotStatus | "failed"
  className?: string
}) {
  if (status === null) return null

  return (
    <span
      title={STATUS[status].label}
      className={cn(
        "absolute -right-px -bottom-px size-1.5 rounded-full ring-[1.5px] ring-sidebar",
        STATUS[status].dot,
        className,
      )}
    >
      <span className="sr-only">{STATUS[status].label}</span>
    </span>
  )
}
