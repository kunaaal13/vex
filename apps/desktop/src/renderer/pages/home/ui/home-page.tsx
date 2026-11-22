// Home: a greeting, Vector's composer, and useful ways back into the user's bots.

import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { cardNeedsUser } from "@vex/core/desk/desk"
import { needsYouCount } from "@vex/core/inbox/inbox"
import type { InboxItem } from "@vex/core/inbox/schema"
import { type ReactNode, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { z } from "zod"

import { StatusDot } from "@/entities/bot"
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
import { SettingsCard } from "@/shared/ui/settings-panel"

import {
  chooseGreeting,
  formatGreeting,
  greeting,
  greetingPeriod,
  roleLine,
} from "../model/greeting"
import type { GreetingPeriod } from "../model/greeting"
import { homeActivityTime, homeBots, homeConversation } from "../model/home-bots"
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
    <h1 className="font-display text-xl leading-snug font-medium break-words text-foreground">
      {formatGreeting(line, name)}
    </h1>
  )
}

/** The attention summary links to Inbox only while something waits. */
function NeedsYou({ count }: { count: number }) {
  if (count === 0) return null

  const label = count === 1 ? "1 thing needs you" : `${count} things need you`

  return (
    <Link
      to="/inbox"
      className="group inline-flex min-h-11 items-center gap-2 justify-self-start rounded-md px-2 text-sm text-foreground transition-colors hover:bg-hover focus-visible:focus-ring"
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
  "flex min-h-16 w-full min-w-0 items-center gap-3 px-3 py-2 text-start text-sm text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:focus-ring-inset"

/** A conversation shortcut keeps its preview, status and destination on the same thread. */
function BotShortcut({ bot, inbox, now }: { bot: Bot; inbox: readonly InboxItem[]; now: number }) {
  const conversation = homeConversation(bot.id, inbox)
  const item = conversation?.item
  const title = item?.threadTitle.trim() || bot.name
  const preview = item ? roleLine(item.text) : ""
  const label = conversation?.label ?? (bot.paused ? "Paused" : null)

  return (
    <li>
      <SettingsCard className="rounded-xl">
        <Link
          to="/bots/$botId"
          params={{ botId: bot.id }}
          search={{ thread: item?.threadId }}
          title={item ? `${title} — ${bot.name}` : bot.name}
          className={SHORTCUT}
        >
          <span aria-hidden="true" className="relative shrink-0">
            <BotAvatar avatar={bot.avatar} size={32} />
            <StatusDot status={conversation?.status ?? null} className="ring-app-content" />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate text-sm font-medium text-foreground">{title}</span>
            {item ? (
              <span className="truncate text-xs">
                <span>{bot.name}</span>
                {preview ? <span> · {preview}</span> : null}
              </span>
            ) : null}
          </span>
          <span className="grid shrink-0 justify-items-end gap-0.5 text-2xs">
            {item ? (
              <time
                dateTime={new Date(item.at).toISOString()}
                title={new Date(item.at).toLocaleString()}
                className="tabular-nums"
              >
                {homeActivityTime(item.at, now)}
              </time>
            ) : null}
            {label ? <span>{label}</span> : null}
          </span>
        </Link>
      </SettingsCard>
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
  const now = useNow(60_000)

  if (bots.length === 0) return null

  return (
    <nav aria-label="Your bots" className="grid min-w-0 gap-3">
      <h2 className="text-sm font-medium text-foreground">Jump back in</h2>
      <ul className="grid gap-3">
        {bots.slice(0, 3).map((bot) => (
          <BotShortcut key={bot.id} bot={bot} inbox={inbox} now={now} />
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
    <div className="grid justify-items-start gap-2">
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
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <AmbientBackground dotMask="[mask-image:radial-gradient(ellipse_75%_65%_at_50%_42%,#000_30%,transparent_78%)]" />
      <div className="relative mx-auto my-auto w-full max-w-3xl shrink-0 px-4 py-12 sm:px-6 sm:py-16">
        <section aria-label={vector ? "Ask Vector" : "Home"} className="grid min-w-0 gap-6">
          <header className="grid min-w-0 gap-1">
            <p className="text-xs text-muted-foreground">Home</p>
            <HomeGreeting
              key={`${userId}:${period}`}
              name={name}
              userId={userId}
              hour={hour}
              period={period}
            />
          </header>
          {showDraft ? <HomeComposerDraft draft={pendingDraft} /> : null}
          {vector ? (
            <Suspense fallback={null}>
              <VectorComposer userId={userId} vector={vector} pendingDraft={pendingDraft} />
            </Suspense>
          ) : null}
          {start.kind === "failed" ? (
            <div role="alert" className="grid justify-items-center gap-2 text-md text-destructive">
              <p>Could not load Vector.</p>
              <Button variant="outline" onClick={() => void bots.refetch()}>
                Try again
              </Button>
            </div>
          ) : null}
          {start.kind === "first-bot" ? (
            <StartBlock
              title="No bot yet"
              line="Bots do the work in Vex. Tell one what you need and it takes it from there."
            >
              <Button render={<Link to="/bots/new" />}>Create a bot</Button>
            </StartBlock>
          ) : null}
          {start.kind === "no-vector" ? (
            <StartBlock title="Vector is not in your bot list" line="Your bots are in the sidebar.">
              <Button variant="outline" onClick={() => void bots.refetch()}>
                Try again
              </Button>
            </StartBlock>
          ) : null}
          <NeedsYou count={needsYou} />
          {yours ? <BotShortcuts bots={yours} inbox={inboxItems} /> : null}
        </section>
      </div>
    </main>
  )
}
