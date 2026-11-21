import type { BotStatus } from "@vex/core/inbox/inbox"
import { cn } from "cn"

import {
  CircleAlert,
  type IconComponent,
  Loader2,
  MessageSquareText,
  ShieldQuestion,
} from "@/shared/ui/icons"
import { STATUS_TONE } from "@/shared/ui/status-chip"

/** How one bot state shows on its avatar: the words, glyph and badge colour for it. */
interface StatusLook {
  label: string
  icon: IconComponent
  badge: string
}

const STATUS = {
  waiting: {
    label: "Waiting on you",
    icon: ShieldQuestion,
    badge: "bg-warning text-warning-foreground",
  },
  // Live work is the info hue everywhere ("running" in the shared tone map), never green.
  working: {
    label: "Working",
    icon: Loader2,
    badge: cn(STATUS_TONE.running.fill, "text-info-on-fill"),
  },
  unread: {
    label: "New reply",
    icon: MessageSquareText,
    badge: "bg-info text-info-on-fill",
  },
  failed: {
    label: "Reply failed",
    icon: CircleAlert,
    badge: "bg-destructive text-destructive-foreground",
  },
} satisfies Record<NonNullable<BotStatus> | "failed", StatusLook>

/**
 * A bot's state on its avatar. A distinct glyph carries the state without colour or motion.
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

  const { label, icon: Icon, badge } = STATUS[status]

  return (
    <span
      title={label}
      className={cn(
        "absolute -right-px -bottom-px grid size-4 place-items-center rounded-full ring-[1.5px] ring-sidebar",
        badge,
        className,
      )}
    >
      <Icon
        className={cn(
          "size-2.5",
          status === "working" && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden="true"
      />
      <span className="sr-only">{label}</span>
    </span>
  )
}
