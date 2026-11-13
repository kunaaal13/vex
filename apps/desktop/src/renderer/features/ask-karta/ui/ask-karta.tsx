import type { Bot } from "@kriyabot/protocol/hub-socket"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { ArrowUpRight } from "@/shared/ui/icons"

/** The user's Karta, once the hub has loaded its bots; null until then. */
export function useKarta(): Bot | null {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))

  return bots.data?.find((bot) => bot.kind === "karta") ?? null
}

/** A link that opens Karta's chat with `prompt` in the composer, ready to send. */
export function AskKartaLink({
  prompt,
  className,
  children,
}: {
  prompt: string
  className?: string
  children: ReactNode
}) {
  const karta = useKarta()

  if (!karta) return null

  return (
    <Link
      to="/bots/$botId"
      params={{ botId: karta.id }}
      search={{ ask: prompt }}
      className={className}
    >
      {children}
    </Link>
  )
}

/** "Ask Karta" action with a contextual prompt, used in the settings footer. */
export function AskKartaButton({ prompt }: { prompt: string }) {
  const karta = useKarta()

  if (!karta) return null

  return (
    <Button
      variant="outline"
      size="sm"
      render={<Link to="/bots/$botId" params={{ botId: karta.id }} search={{ ask: prompt }} />}
    >
      <BotAvatar avatar={karta.avatar} size={16} />
      Ask Karta
    </Button>
  )
}

/** What a new user can start with: one tap opens Karta with the idea ready to send. */
const FIRST_IDEAS = [
  "Send me a short news briefing every weekday morning",
  "Plan my meals for the week and make a shopping list",
  "Help me keep track of my spending",
  "Help me write and polish emails",
]

/**
 * The first-run welcome (no bots yet): Karta introduces itself and offers ideas to start from.
 * Renders nothing once the user has a bot.
 */
export function KartaWelcome() {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const karta = useKarta()

  const hasBots = bots.data?.some((bot) => bot.kind === "bot") ?? true

  if (!karta || hasBots) return null

  return (
    <section
      aria-label="Get started with Karta"
      className="grid gap-4 rounded-xl border border-border bg-foreground/2 p-5"
    >
      <div className="flex items-center gap-3">
        <BotAvatar avatar={karta.avatar} size={44} activity="speaking" />
        <div className="grid gap-0.5">
          <h2 className="font-display text-md font-semibold">Hi, I'm Karta</h2>
          <p className="text-md text-muted-foreground">
            Tell me what you want help with, and I'll set up bots that do it for you.
          </p>
        </div>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {FIRST_IDEAS.map((idea) => (
          <li key={idea}>
            <AskKartaLink
              prompt={idea}
              className="flex h-full items-start justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-md transition-colors hover:bg-secondary"
            >
              {idea}
              <ArrowUpRight
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </AskKartaLink>
          </li>
        ))}
      </ul>
      <AskKartaLink
        prompt=""
        className="justify-self-start text-md text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Or tell Karta something else
      </AskKartaLink>
    </section>
  )
}
