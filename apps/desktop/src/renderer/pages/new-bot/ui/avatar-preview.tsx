import type { OrbLook } from "@vex/core/protocol/bot-avatars"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"

import { BotAvatar } from "@/shared/ui/bot-avatar"

const HIDDEN = { opacity: 0 }
const VISIBLE = { opacity: 1 }
const MUTED = { opacity: 0.72 }
const FADE_THROUGH = { duration: 0.06, ease: "linear" } as const
const SETTLE = { duration: 0.12, ease: "linear" } as const
const INSTANT = { duration: 0 }

/** Holds a quiet editing state; changed identities fade through without overlapping live orbs. */
export function AvatarPreview({ avatar, pending }: { avatar: OrbLook; pending: boolean }) {
  const reduced = useReducedMotion()
  const detail = "detail" in avatar ? (avatar.detail ?? 0) : 0
  const identity = `${avatar.preset}:${avatar.finish}:${detail}`

  return (
    <motion.div
      className="relative size-22"
      aria-hidden="true"
      initial={false}
      animate={pending ? MUTED : VISIBLE}
      transition={reduced ? INSTANT : SETTLE}
    >
      <AnimatePresence initial={false} mode="wait">
        <motion.div
          key={identity}
          className="absolute inset-0"
          initial={HIDDEN}
          animate={VISIBLE}
          exit={HIDDEN}
          transition={reduced ? INSTANT : FADE_THROUGH}
        >
          <BotAvatar avatar={avatar} size={88} />
        </motion.div>
      </AnimatePresence>
    </motion.div>
  )
}
