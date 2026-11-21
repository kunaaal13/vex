// Home: a greeting, Vector's composer, and useful ways back into the user's bots.

import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { cardNeedsUser } from "@vex/core/desk/desk"
import { botStatus, needsYouCount } from "@vex/core/inbox/inbox"
import type { InboxItem } from "@vex/core/inbox/schema"
import { cn } from "cn"
import { type ReactNode, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { z } from "zod"

import { rosterFace, StatusDot } from "@/entities/bot"
import { greetingName } from "@/features/account-name"
import { readGreetingContext } from "@/features/contextual-greetings"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import type { SessionUser } from "@/shared/auth/session"
import { useNow } from "@/shared/hooks/use-now"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import { readDraft, saveDraft } from "@/shared/lib/drafts"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
import { ArrowRight } from "@/shared/ui/icons"
import { PageBody } from "@/shared/ui/page-body"
import { DISPLAY_TITLE } from "@/shared/ui/page-header"
import { StatusDot as ToneDot } from "@/shared/ui/status-chip"

import {
  chooseGreeting,
  formatGreeting,
  greeting,
  greetingPeriod,
  roleLine,
} from "../model/greeting"
import type { GreetingPeriod } from "../model/greeting"
import { homeBots } from "../model/home-bots"
import { homeStart } from "../model/home-start"
import { HomeComposerDraft, type HomeDraft, VECTOR_PENDING_DRAFT } from "./home-composer-draft"

function loadVectorComposer() {
  return import("./vector-composer").then((module) => ({ default: module.VectorComposer }))
}

const VectorComposer = lazy(loadVectorComposer)

const greetingHistorySchema = z.array(z.string()).max(12)

function HomeGreeting({
  name,
  userId,
  hour,
  period,
}: {
  name: string
  userId: string
  hour: number
  period: GreetingPeriod
}) {
  const [history, setHistory] = useStoredState(
    `vex:greeting-history:${userId}`,
    greetingHistorySchema,
    [],
  )
  const initialHistory = useRef(history)
  const [line] = useState(
    () => chooseGreeting(period, history, readGreetingContext(userId)) ?? greeting(name, hour),
  )

  useEffect(() => {
    setHistory([line, ...initialHistory.current.filter((item) => item !== line)].slice(0, 12))
  }, [line, setHistory])

  return (
    <h1 className={cn(DISPLAY_TITLE, "text-3xl break-words sm:text-4xl")}>
      {formatGreeting(line, name)}
    </h1>
  )
}

/** "3 things need you": a quiet pill to the Inbox, shown only while something waits. */
function NeedsYou({ count }: { count: number }) {
  if (count === 0) return null

  const label = count === 1 ? "1 thing needs you" : `${count} things need you`

  return (
    <Link
      to="/inbox"
      className="group inline-flex h-7 items-center gap-2 justify-self-center rounded-full border border-warning-edge bg-warning-tint px-3 text-md text-foreground transition-colors hover:border-warning focus-visible:focus-ring"
    >
      <ToneDot tone="warning" />
      {label}
      <ArrowRight
        aria-hidden="true"
        className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground"
      />
    </Link>
  )
}

const SHORTCUT =
  "flex min-h-12 w-full min-w-0 items-center gap-3 rounded-lg px-3 text-left text-sm text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:focus-ring"

/** A bot's face, status and role link back to its chat. */
function BotShortcut({ bot, inbox }: { bot: Bot; inbox: readonly InboxItem[] }) {
  const role = roleLine(bot.role)
  const activity = rosterFace(inbox, bot.id, bot.paused)

  return (
    <li>
      <Link
        to="/bots/$botId"
        params={{ botId: bot.id }}
        title={role ? `${bot.name} — ${role}` : bot.name}
        className={SHORTCUT}
      >
        <span className="relative shrink-0">
          <BotAvatar avatar={bot.avatar} size={32} />
          <StatusDot
            status={activity === "error" ? "failed" : botStatus(inbox, bot.id)}
            className="ring-app-content"
          />
        </span>
        <span className="max-w-40 shrink-0 truncate text-md font-medium text-foreground">
          {bot.name}
        </span>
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
    <nav
      aria-label="Your bots"
      className="mx-auto grid w-fit max-w-full grid-cols-[minmax(0,1fr)] gap-1"
    >
      <h2 className="px-2 text-xs text-muted-foreground">Jump back in</h2>
      <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
        {bots.slice(0, 3).map((bot) => (
          <BotShortcut key={bot.id} bot={bot} inbox={inbox} />
        ))}
      </ul>
    </nav>
  )
}

/** What Home offers in place of the composer: a title, one line, and the one action. */
function StartBlock({
  title,
  line,
  children,
}: {
  title: string
  line: string
  children: ReactNode
}) {
  return (
    <div className="grid justify-items-center gap-2 text-center">
      <h2 className="text-md font-medium text-foreground">{title}</h2>
      <p className="max-w-sm text-md text-balance text-muted-foreground">{line}</p>
      <div className="mt-1">{children}</div>
    </div>
  )
}

/** The default screen: greet, take a request for Vector, and list the user's bots. */
export function HomePage({ user }: { user: SessionUser }) {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const inbox = useQuery(hubQueries.inbox(userId))
  const desk = useQuery(hubQueries.desk(userId))

  const now = useNow(60_000)
  const [pendingText, setPendingText] = useState(
    () => readDraft(userId, VECTOR_PENDING_DRAFT) || null,
  )
  const pendingFocus = useRef(false)
  const setPendingFocus = useCallback((focused: boolean) => {
    pendingFocus.current = focused
  }, [])
  const takePendingFocus = useCallback(() => {
    const focused = pendingFocus.current

    pendingFocus.current = false

    return focused
  }, [])
  const [composerReady, setComposerReady] = useState(false)
  const writePending = useCallback(
    (text: string | null) => {
      setPendingText(text)
      saveDraft(userId, VECTOR_PENDING_DRAFT, text ?? "")
    },
    [userId],
  )

  useEffect(() => {
    // Start loading the editor in parallel with the bot list.
    void loadVectorComposer().catch(() => undefined)
  }, [])

  const pendingDraft: HomeDraft = {
    text: pendingText,
    write: writePending,
    setFocused: setPendingFocus,
    takeFocus: takePendingFocus,
    setReady: setComposerReady,
  }

  const inboxItems = inbox.data ?? []
  const asks = (desk.data ?? []).filter((card) => cardNeedsUser(card, now)).length
  const needsYou = needsYouCount(inboxItems) + asks
  const yours = bots.data ? homeBots(bots.data, inboxItems) : null
  const start = homeStart(bots.data, bots.isError)
  const vector = start.kind === "composer" ? start.vector : null
  const showDraft =
    !composerReady && (vector !== null || start.kind === "loading" || start.kind === "failed")
  const name = greetingName(user.name)
  const hour = new Date(now).getHours()
  const period = greetingPeriod(hour)

  return (
    <main className="relative flex min-h-0 flex-1 flex-col">
      {/* Outside the scroller, so the texture stays behind the window instead of scrolling away. */}
      <AmbientBackground />
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* The hero inset lifts the greeting and box a little above the middle. */}
        <PageBody inset="hero" className="relative flex-1">
          <section aria-label={vector ? "Ask Vector" : "Home"} className="grid gap-7">
            <NeedsYou count={needsYou} />
            <div className="min-w-0 text-center">
              <HomeGreeting
                key={`${userId}:${period}`}
                name={name}
                userId={userId}
                hour={hour}
                period={period}
              />
            </div>
            {showDraft ? <HomeComposerDraft draft={pendingDraft} /> : null}
            {vector ? (
              <Suspense fallback={null}>
                <VectorComposer userId={userId} vector={vector} pendingDraft={pendingDraft} />
              </Suspense>
            ) : null}
            {start.kind === "failed" ? (
              <div
                role="alert"
                className="grid justify-items-center gap-2 text-md text-destructive"
              >
                <p>Could not load Vector.</p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={bots.isFetching}
                  onClick={() => void bots.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : null}
            {start.kind === "first-bot" ? (
              <StartBlock
                title="No bots yet"
                line="Bots do the work in Vex. Tell one what you need and it takes it from there."
              >
                <Button render={<Link to="/bots/new" />}>New bot</Button>
              </StartBlock>
            ) : null}
            {start.kind === "no-vector" ? (
              <StartBlock
                title="Vector isn't available right now"
                line="Reload your bots, or open one from the sidebar."
              >
                <Button
                  variant="outline"
                  size="sm"
                  disabled={bots.isFetching}
                  onClick={() => void bots.refetch()}
                >
                  Reload bots
                </Button>
              </StartBlock>
            ) : null}
            {yours ? <BotShortcuts bots={yours} inbox={inboxItems} /> : null}
          </section>
        </PageBody>
      </div>
    </main>
  )
}
