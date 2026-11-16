import type { OrbLook } from "@vex/protocol/bot-avatars"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"

import { BotAvatar } from "@/shared/ui/bot-avatar"

const HIDDEN = { opacity: 0 }
const VISIBLE = { opacity: 1 }
const CROSSFADE = { duration: 0.12, ease: "linear" } as const
const INSTANT = { duration: 0 }

/** Keeps the preview occupied while a changed identity gently replaces the previous one. */
export function AvatarPreview({ avatar }: { avatar: OrbLook }) {
  const reduced = useReducedMotion()
  const detail = "detail" in avatar ? (avatar.detail ?? 0) : 0
  const identity = `${avatar.preset}:${avatar.finish}:${detail}`

  return (
    <div className="relative size-22" aria-hidden="true">
      <AnimatePresence initial={false}>
        <motion.div
          key={identity}
          className="absolute inset-0"
          initial={HIDDEN}
          animate={VISIBLE}
          exit={HIDDEN}
          transition={reduced ? INSTANT : CROSSFADE}
        >
          <BotAvatar avatar={avatar} size={88} />
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
