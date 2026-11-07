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

/** The frame for sign-in and sign-up: a brand panel beside the form on wide screens. */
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
    <main className="grid min-h-svh lg:grid-cols-2">
      <section
        aria-hidden="true"
        className="relative hidden flex-col justify-between overflow-hidden border-r bg-muted/40 p-10 lg:flex"
      >
        <Brand />
        <div className="grid gap-8">
          <div className="flex flex-wrap gap-4">
            {CREW.map((kind, index) => (
              <BotAvatar
                key={kind}
                avatar={kind}
                size={64}
                activity={index === 2 ? "speaking" : "idle"}
              />
            ))}
          </div>
          <div className="grid max-w-md gap-3">
            <p className="text-3xl font-semibold tracking-tight text-balance">
              A team of bots that act for you.
            </p>
            <p className="text-muted-foreground">
              Run them on your own models and subscriptions, give them tools over MCP, and approve
              anything risky before it happens.
            </p>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Kriya (क्रिया): action.</p>
      </section>

      <section className="grid place-items-center p-6 sm:p-10">
        <div className="grid w-full max-w-sm gap-8">
          <div className="lg:hidden">
            <Brand />
          </div>
          <header className="grid gap-1.5">
            <h1 className="font-display text-2xl font-semibold tracking-[-0.02em]">{title}</h1>
            <p className="text-sm text-muted-foreground">{description}</p>
          </header>
          {children}
          <p className="text-center text-sm text-muted-foreground">{footer}</p>
        </div>
      </section>
    </main>
  )
}

function Brand() {
  return (
    <span className="flex items-center gap-2">
      <span className="grid size-8 place-items-center rounded-lg bg-foreground text-sm font-bold text-background">
        K
      </span>
      <span className="text-lg font-semibold tracking-tight">Kriya</span>
    </span>
  )
}
