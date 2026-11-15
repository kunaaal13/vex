// Home: a greeting, Vector's composer, and useful ways back into the user's bots.

import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cardNeedsUser } from "@vex/chat/desk"
import { botStatus, needsYouCount } from "@vex/chat/inbox"
import type { Bot } from "@vex/protocol/hub-socket"
import type { InboxItem } from "@vex/protocol/inbox"

import { rosterFace, StatusDot } from "@/entities/bot"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import type { SessionUser } from "@/shared/auth/session"
import { useNow } from "@/shared/hooks/use-now"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { AmbientDots } from "@/shared/ui/effects/ambient-dots"
import { ArrowRight } from "@/shared/ui/icons"

import { greeting, roleLine } from "../model/greeting"
import { homeBots } from "../model/home-bots"
import { ComposerSkeleton, VectorComposer } from "./vector-composer"

/** "3 things need you": a quiet pill to the Inbox, shown only while something waits. */
function NeedsYou({ count }: { count: number }) {
  if (count === 0) return null

  const label = count === 1 ? "1 thing needs you" : `${count} things need you`

  return (
    <Link
      to="/inbox"
      className="group inline-flex h-7 items-center gap-2 justify-self-center rounded-full bg-warning/10 px-3 text-md text-foreground transition-colors hover:bg-warning/16"
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
      {label}
      <ArrowRight
        aria-hidden="true"
        className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground"
      />
    </Link>
  )
}

const SHORTCUT =
  "flex min-h-11 w-full min-w-0 items-center gap-4 rounded-lg px-2 text-left text-sm text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"

/** A bot's face, status and role link back to its chat. */
function BotShortcut({ bot, inbox }: { bot: Bot; inbox: readonly InboxItem[] }) {
  const role = roleLine(bot.role)

  return (
    <li>
      <Link to="/bots/$botId" params={{ botId: bot.id }} title={role} className={SHORTCUT}>
        <span className="relative shrink-0">
          <BotAvatar
            avatar={bot.avatar}
            size={20}
            activity={rosterFace(inbox, bot.id, bot.paused)}
          />
          <StatusDot status={botStatus(inbox, bot.id)} className="ring-app-content" />
        </span>
        <span className="min-w-0 truncate text-foreground">{bot.name}</span>
        {role ? <span className="hidden min-w-0 truncate sm:inline">{role}</span> : null}
      </Link>
    </li>
  )
}

/** Up to three bot shortcuts; the full roster remains available in the sidebar. */
export function BotShortcuts({
  bots,
  inbox,
}: {
  bots: readonly Bot[]
  inbox: readonly InboxItem[]
}) {
  if (bots.length === 0) return null

  return (
    <nav aria-label="Your bots" className="mx-auto grid w-fit max-w-full gap-1">
      <ul className="grid gap-1">
        {bots.slice(0, 3).map((bot) => (
          <BotShortcut key={bot.id} bot={bot} inbox={inbox} />
        ))}
      </ul>
    </nav>
  )
}

/** The default screen: greet, take a request for Vector, and list the user's bots. */
export function HomePage({ user }: { user: SessionUser }) {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const inbox = useQuery(hubQueries.inbox(userId))
  const desk = useQuery(hubQueries.desk(userId))

  const now = useNow(60_000)

  const inboxItems = inbox.data ?? []
  const asks = (desk.data ?? []).filter((card) => cardNeedsUser(card, now)).length
  const needsYou = needsYouCount(inboxItems) + asks
  const yours = homeBots(bots.data ?? [], inboxItems)
  const vector = bots.data?.find((bot) => bot.kind === "vector") ?? null
  const firstRun = bots.data !== undefined && !bots.data.some((bot) => bot.kind === "bot")
  const hour = new Date(now).getHours()

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <AmbientDots className="pointer-events-none absolute inset-0 h-full w-full [mask-image:radial-gradient(ellipse_75%_65%_at_50%_42%,#000_30%,transparent_78%)]" />
      <div className="relative mx-auto flex min-h-full w-full max-w-(--app-chat-max-width) flex-col px-4">
        {/* Bottom padding lifts the greeting and box a little above the middle. */}
        <section
          aria-label="Ask Vector"
          className="grid flex-1 content-center gap-5 pt-12 pb-[max(3rem,10vh)]"
        >
          <NeedsYou count={needsYou} />
          <div className="grid justify-items-center gap-2 text-center">
            <span className="text-xs font-medium text-muted-foreground">Ask Vector</span>
            <h1 className="font-display text-[28px] leading-tight font-medium tracking-[-0.02em] text-balance text-foreground">
              {greeting(user.name, hour)}
            </h1>
          </div>
          {bots.data === undefined && bots.isError ? (
            <div role="alert" className="grid justify-items-center gap-2 text-md text-destructive">
              <p>Could not load Vector.</p>
              <Button variant="outline" onClick={() => void bots.refetch()}>
                Try again
              </Button>
            </div>
          ) : null}
          {bots.data === undefined && !bots.isError ? <ComposerSkeleton /> : null}
          {bots.data !== undefined && !vector ? (
            <div className="grid justify-items-center gap-2 text-center text-md text-muted-foreground">
              <p>Vector is unavailable. Refresh your bots or create a bot.</p>
              <Button variant="outline" onClick={() => void bots.refetch()}>
                Refresh bots
              </Button>
              <Link to="/bots/new" className="underline underline-offset-4">
                Create a bot
              </Link>
            </div>
          ) : null}
          {vector ? <VectorComposer userId={userId} vector={vector} firstRun={firstRun} /> : null}
          <div className="pt-3">
            <BotShortcuts bots={yours} inbox={inboxItems} />
          </div>
        </section>
      </div>
    </main>
  )
}
