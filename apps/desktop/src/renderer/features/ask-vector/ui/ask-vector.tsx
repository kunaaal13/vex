import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/protocol/hub-socket"
import type { ReactNode } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { ArrowUpRight } from "@/shared/ui/icons"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

/** The user's Vector, once the hub has loaded its bots; null until then. */
export function useVector(): Bot | null {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))

  return bots.data?.find((bot) => bot.kind === "vector") ?? null
}

/** A link that opens Vector's chat with `prompt` in the composer, ready to send. */
export function AskVectorLink({
  prompt,
  className,
  children,
}: {
  prompt: string
  className?: string
  children: ReactNode
}) {
  const vector = useVector()

  if (!vector) return null

  return (
    <Link
      to="/bots/$botId"
      params={{ botId: vector.id }}
      search={{ ask: prompt }}
      className={className}
    >
      {children}
    </Link>
  )
}

/**
 * Vector's face floating in the corner of a page: hover names it, a click opens Vector's chat with
 * `prompt` ready to send. Place it inside a `relative` frame that does not scroll.
 */
export function AskVectorFloat({ prompt }: { prompt: string }) {
  const vector = useVector()

  if (!vector) return null

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/bots/$botId"
            params={{ botId: vector.id }}
            search={{ ask: prompt }}
            aria-label="Ask Vector"
            className="absolute right-5 bottom-5 z-10 grid size-11 place-items-center rounded-full border border-border bg-popover shadow-lg shadow-black/20 transition-transform duration-150 hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-95 motion-reduce:transition-none"
          />
        }
      >
        <BotAvatar avatar={vector.avatar} size={28} />
      </TooltipTrigger>
      <TooltipContent side="left">Ask Vector</TooltipContent>
    </Tooltip>
  )
}

/** What a new user can start with: one tap opens Vector with the idea ready to send. */
const FIRST_IDEAS = [
  "Send me a short news briefing every weekday morning",
  "Plan my meals for the week and make a shopping list",
  "Help me keep track of my spending",
  "Help me write and polish emails",
]

/**
 * The first-run welcome (no bots yet): Vector introduces itself and offers ideas to start from.
 * Renders nothing once the user has a bot.
 */
export function VectorWelcome() {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const vector = useVector()

  const hasBots = bots.data?.some((bot) => bot.kind === "bot") ?? true

  if (!vector || hasBots) return null

  return (
    <section
      aria-label="Get started with Vector"
      className="grid gap-4 rounded-xl border border-border bg-foreground/2 p-5"
    >
      <div className="flex items-center gap-3">
        <BotAvatar avatar={vector.avatar} size={44} activity="speaking" />
        <div className="grid gap-0.5">
          <h2 className="font-display text-md font-semibold">Hi, I'm Vector</h2>
          <p className="text-md text-muted-foreground">
            Tell me what you want help with, and I'll set up bots that do it for you.
          </p>
        </div>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {FIRST_IDEAS.map((idea) => (
          <li key={idea}>
            <AskVectorLink
              prompt={idea}
              className="flex h-full items-start justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-md transition-colors hover:bg-secondary"
            >
              {idea}
              <ArrowUpRight
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </AskVectorLink>
          </li>
        ))}
      </ul>
      <AskVectorLink
        prompt=""
        className="justify-self-start text-md text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Or tell Vector something else
      </AskVectorLink>
    </section>
  )
}
