import { type BotAvatarKind, lookOf } from "@kriyabot/protocol/bot-avatars"
import { cn } from "cn"
import { type ReactNode, useRef, useState } from "react"

import { useFocusWithin } from "@/shared/hooks/use-focus-within"
import { useInterval } from "@/shared/hooks/use-interval"
import { useMediaQuery } from "@/shared/hooks/use-media-query"

import { BotAvatar } from "./bot-avatar"

interface CrewSeat {
  kind: BotAvatarKind
  /** Drops the seat to draw the soft arc: the ends sit lowest. */
  arc: string
  /** Offsets the seat's float so the crew never bobs in unison. */
  step: string
}

const CREW = [
  { kind: "blue-rectangle", arc: "translate-y-4", step: "[--auth-step:0]" },
  { kind: "coral-circle", arc: "translate-y-1.5", step: "[--auth-step:3]" },
  { kind: "green-hexagon", arc: "translate-y-0", step: "[--auth-step:1]" },
  { kind: "violet-square", arc: "translate-y-0", step: "[--auth-step:4]" },
  { kind: "pink-hexagon", arc: "translate-y-1.5", step: "[--auth-step:2]" },
  { kind: "teal-circle", arc: "translate-y-4", step: "[--auth-step:5]" },
] as const satisfies readonly CrewSeat[]

/** How long each bot holds the floor before the next one speaks. */
const TURN_MS = 3600

/**
 * The frame for sign-in and sign-up: one calm centred column. The crew floats on top, taking
 * turns to speak, and falls quiet while the person types; then the title, the form,
 * the switch link, and what the name means at the bottom.
 */
export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string
  description: string
  children: ReactNode
  footer: ReactNode
}) {
  const formRef = useRef<HTMLDivElement>(null)
  const typing = useFocusWithin(formRef)
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")

  const [speaker, setSpeaker] = useState(2)

  const turnsPaused = typing || reducedMotion
  const activeSpeaker = turnsPaused ? null : speaker

  useInterval(
    () => setSpeaker((current) => (current + 1) % CREW.length),
    turnsPaused ? null : TURN_MS,
  )

  return (
    <main className="relative grid min-h-svh place-items-center overflow-hidden px-6 pt-16 pb-24">
      {/* No title bar on this page: the top strip drags the window. */}
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-11 [-webkit-app-region:drag]" />
      <div className="grid w-full max-w-sm gap-9">
        <div className="grid justify-items-center gap-9">
          <div
            aria-hidden="true"
            className="auth-enter relative flex items-start justify-center gap-1.5 [--auth-step:0]"
          >
            <div className="pointer-events-none absolute inset-x-[-15%] -top-10 -bottom-8 -z-10 bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--foreground)_7%,transparent),transparent)]" />
            {CREW.map((seat, index) => (
              <span key={seat.kind} className={seat.arc}>
                <span className={cn("auth-float block", seat.step)}>
                  <BotAvatar
                    avatar={lookOf(seat.kind)}
                    size={60}
                    activity={index === activeSpeaker ? "speaking" : "idle"}
                  />
                </span>
              </span>
            ))}
          </div>
          <header className="auth-enter grid justify-items-center gap-2 text-center [--auth-step:1]">
            <h1 className="font-display text-[2rem] leading-[1.1] font-semibold tracking-[-0.025em] text-balance">
              {title}
            </h1>
            <p className="max-w-[40ch] text-sm leading-normal text-balance text-muted-foreground">
              {description}
            </p>
          </header>
        </div>
        <div className="grid gap-6">
          <div ref={formRef} className="auth-enter [--auth-step:2]">
            {children}
          </div>
          <p className="auth-enter text-center text-md text-muted-foreground [--auth-step:3]">
            {footer}
          </p>
        </div>
      </div>
      <footer className="auth-enter absolute inset-x-0 bottom-8 grid justify-items-center gap-1 px-6 text-center [--auth-step:4]">
        <p lang="hi" className="text-base leading-normal text-muted-foreground">
          क्रिया
        </p>
        <p className="text-xs leading-normal text-muted-foreground/70">Kriya means action.</p>
      </footer>
    </main>
  )
}
