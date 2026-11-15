// Home: a calm start screen. A greeting and Vector's composer sit just above the middle, with the
// user's bots and the ways to build one by hand as a quiet row of pills under it.

import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cardNeedsUser } from "@vex/chat/desk"
import { botStatus, needsYouCount } from "@vex/chat/inbox"
import type { Bot } from "@vex/protocol/hub-socket"
import type { InboxItem } from "@vex/protocol/inbox"
import { cn } from "cn"

import { botRoster, rosterFace, StatusDot } from "@/entities/bot"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import type { SessionUser } from "@/shared/auth/session"
import { useNow } from "@/shared/hooks/use-now"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { AmbientDots } from "@/shared/ui/effects/ambient-dots"
import { ArrowRight, LayoutGrid, Plus } from "@/shared/ui/icons"

import { greeting, roleLine } from "../model/greeting"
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

const PILL =
  "inline-flex h-8 max-w-56 items-center gap-2 rounded-full border border-border/70 px-3 text-md text-muted-foreground transition-colors outline-none hover:border-foreground/20 hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"

/** One of the user's bots as a pill: its face with its status, and its name; the role on hover. */
function BotPill({ bot, inbox }: { bot: Bot; inbox: readonly InboxItem[] }) {
  return (
    <li>
      <Link
        to="/bots/$botId"
        params={{ botId: bot.id }}
        title={roleLine(bot.role)}
        className={cn(PILL, "ps-1.5 text-foreground")}
      >
        <span className="relative shrink-0">
          <BotAvatar
            avatar={bot.avatar}
            size={20}
            activity={rosterFace(inbox, bot.id, bot.paused)}
          />
          <StatusDot status={botStatus(inbox, bot.id)} className="ring-app-content" />
        </span>
        <span className="truncate">{bot.name}</span>
      </Link>
    </li>
  )
}

/** The user's bots and the two ways to build one by hand, as one quiet row of pills. */
function BotPills({ bots, inbox }: { bots: readonly Bot[]; inbox: readonly InboxItem[] }) {
  return (
    <nav aria-label="Your bots" className="grid justify-items-center gap-2.5">
      {bots.length > 0 ? <h2 className="text-xs text-muted-foreground">Jump back in</h2> : null}
      <ul className="flex flex-wrap justify-center gap-2">
        {bots.map((bot) => (
          <BotPill key={bot.id} bot={bot} inbox={inbox} />
        ))}
        <li>
          <Link to="/bots/new" className={cn(PILL, "border-dashed")}>
            <Plus aria-hidden="true" className="size-3.5" />
            New bot
          </Link>
        </li>
        <li>
          <Link to="/bots/gallery" className={cn(PILL, "border-dashed")}>
            <LayoutGrid aria-hidden="true" className="size-3.5" />
            Templates
          </Link>
        </li>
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
  const roster = botRoster(bots.data ?? [])
  const candidates = [...roster.main, ...roster.sections.flatMap((s) => s.bots)]
  const recent = (bot: Bot) =>
    Math.max(0, ...inboxItems.filter((item) => item.botId === bot.id).map((item) => item.at))
  const yours = [...roster.pinned, ...candidates.toSorted((a, b) => recent(b) - recent(a))].slice(
    0,
    5,
  )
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
              <p>Vector is unavailable. Refresh your bots or create one below.</p>
              <Button variant="outline" onClick={() => void bots.refetch()}>
                Refresh bots
              </Button>
            </div>
          ) : null}
          {vector ? <VectorComposer userId={userId} vector={vector} firstRun={firstRun} /> : null}
          <div className="pt-3">
            <BotPills bots={yours} inbox={inboxItems} />
          </div>
        </section>
      </div>
    </main>
  )
}
