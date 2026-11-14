import type { BotStatus } from "@kriyabot/chat/inbox"
import { cn } from "cn"

/** How one bot state shows on its avatar: the words for it and the dot's colour. */
interface StatusLook {
  label: string
  dot: string
}

const STATUS = {
  waiting: { label: "Waiting on you", dot: "bg-warning" },
  working: { label: "Working", dot: "bg-success" },
  unread: { label: "New reply", dot: "bg-info" },
} satisfies Record<NonNullable<BotStatus>, StatusLook>

/**
 * A bot's state on its avatar. Only a new reply shows as a small dot: the face itself shows
 * waiting and working (`rosterFace`), so those are named for screen readers only. `className`
 * sets the ring colour to match the surface it sits on.
 */
export function StatusDot({ status, className }: { status: BotStatus; className?: string }) {
  if (status === null) return null

  if (status !== "unread") return <span className="sr-only">{STATUS[status].label}</span>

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
