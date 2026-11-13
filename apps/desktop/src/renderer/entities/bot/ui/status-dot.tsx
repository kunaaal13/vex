import type { BotStatus } from "@kriyabot/chat/inbox"
import { cn } from "cn"

/** How one bot state shows on its avatar: the words for it and the dot's colour. */
interface StatusLook {
  label: string
  dot: string
}

const STATUS = {
  waiting: { label: "Waiting on you", dot: "bg-warning" },
  working: { label: "Working", dot: "bg-success animate-pulse" },
  unread: { label: "New reply", dot: "bg-info" },
} satisfies Record<NonNullable<BotStatus>, StatusLook>

/**
 * A bot's state on its avatar: waiting on you, working, or a new reply. `className` sets the ring
 * colour to match the surface it sits on.
 */
export function StatusDot({ status, className }: { status: BotStatus; className?: string }) {
  if (status === null) return null

  return (
    <span
      title={STATUS[status].label}
      className={cn(
        "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-sidebar",
        STATUS[status].dot,
        className,
      )}
    >
      <span className="sr-only">{STATUS[status].label}</span>
    </span>
  )
}
