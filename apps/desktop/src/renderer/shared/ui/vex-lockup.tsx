import { VECTOR_ORB } from "@vex/core/bots/avatars"
import { cn } from "cn"

import { VEX_WORDMARK_PATH } from "@/shared/lib/vex-wordmark"

import { BotAvatar } from "./bot-avatar"

/** The animated Vex orb, using the same identity as Vector. */
export function VexMark({ size = 24, className }: { size?: number; className?: string }) {
  return <BotAvatar avatar={VECTOR_ORB} size={size} variant="mark" className={className ?? ""} />
}

/** The orb and the Vex wordmark, for sign-in and other brand surfaces. */
export function VexLockup({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)} aria-hidden="true">
      <VexMark size={36} />
      <svg viewBox="700 0 1700 500" fill="currentColor" className="h-7 w-auto">
        <path d={VEX_WORDMARK_PATH} />
      </svg>
    </span>
  )
}
