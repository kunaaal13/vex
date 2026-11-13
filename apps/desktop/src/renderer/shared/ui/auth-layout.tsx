import type { BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import type { ReactNode } from "react"

import { BotAvatar } from "./bot-avatar"

const CREW: readonly BotAvatarKind[] = [
  "blue-rectangle",
  "coral-circle",
  "green-hexagon",
  "violet-square",
  "pink-hexagon",
  "teal-circle",
]

/**
 * The frame for sign-in and sign-up: one calm centred column. The crew of bots on top, then the
 * title, the form and its footer; the name's meaning sits quietly at the bottom.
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
  return (
    <main className="relative grid min-h-svh place-items-center px-6 py-16">
      <div className="grid w-full max-w-sm gap-8">
        <div aria-hidden="true" className="flex items-center justify-center gap-2.5">
          {CREW.map((kind, index) => (
            <BotAvatar
              key={kind}
              avatar={kind}
              size={44}
              activity={index === 2 ? "speaking" : "idle"}
            />
          ))}
        </div>
        <header className="grid justify-items-center gap-1.5 text-center">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em]">{title}</h1>
          <p className="text-md text-pretty text-muted-foreground">{description}</p>
        </header>
        {children}
        <p className="text-center text-sm text-muted-foreground">{footer}</p>
      </div>
      <p className="absolute inset-x-0 bottom-6 text-center text-xs text-muted-foreground/70">
        Kriya (क्रिया): action. A team of bots that act for you.
      </p>
    </main>
  )
}
