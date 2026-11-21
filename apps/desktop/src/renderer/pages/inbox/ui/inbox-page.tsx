import { useQuery } from "@tanstack/react-query"
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router"
import { cardNeedsUser, isShowing } from "@vex/core/desk/desk"
import type { DeskCard } from "@vex/core/desk/schema"
import { snoozePresets } from "@vex/core/inbox/lifecycle"
import type { InboxAction, InboxEntry, InboxKind } from "@vex/core/inbox/schema"
import { cn } from "cn"
import { type ReactNode, useRef } from "react"

import { VectorWelcome } from "@/features/ask-vector"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useFocusWithin } from "@/shared/hooks/use-focus-within"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { useNow } from "@/shared/hooks/use-now"
import { ROVING_ITEM, useRovingFocus } from "@/shared/hooks/use-roving-focus"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
import { IconButton } from "@/shared/ui/icon-button"
import {
  AlarmClock,
  Check,
  ChevronRight,
  CircleAlert,
  Clock,
  Loader2,
  type IconComponent,
  MessageSquareText,
  Pin,
  PinOff,
  ShieldQuestion,
  TriangleAlert,
} from "@/shared/ui/icons"
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader } from "@/shared/ui/page-header"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SectionHeading, SettingsCard } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState } from "@/shared/ui/state-view"
import { STATUS_TONE, StatusDot } from "@/shared/ui/status-chip"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ago } from "../model/ago"
import { needsUser } from "../model/commitment-labels"
import { wakeTime } from "../model/inbox-actions"
import { inboxFilterReady, inboxSections, inboxSourceAvailable } from "../model/inbox-sections"
import { plainText } from "../model/plain-text"
import { useArrivals } from "../model/use-arrivals"
import { useCardAnswer } from "../model/use-card-answer"
import { useCommitments } from "../model/use-commitments"
import { useDeskActions } from "../model/use-desk-actions"
import { useInboxActions } from "../model/use-inbox-actions"
import { CardAnswer } from "./card-answer"
import { Commitments } from "./commitments/commitments"
import { DeskNote, DeskTask } from "./desk/desk-cards"

const inboxRoute = getRouteApi("/_authed/inbox")

/** How one inbox kind shows: its label, icon and badge. */
interface KindLook {
  label: string
  icon: IconComponent
  badge: string
}

/** Each kind's word, glyph and colour; the badge on the bot's face carries it in the list. */
const KIND = {
  card: {
    label: "Waiting for your OK",
    icon: ShieldQuestion,
    badge: "bg-warning text-warning-foreground",
  },
  limit: { label: "Usage limit", icon: Clock, badge: "bg-warning text-warning-foreground" },
  routine: {
    label: "Routine paused",
    icon: TriangleAlert,
    badge: "bg-warning text-warning-foreground",
  },
  working: { label: "Working", icon: Loader2, badge: "bg-info text-info-on-fill" },
  unread: { label: "New reply", icon: MessageSquareText, badge: "bg-info text-info-on-fill" },
  failed: {
    label: "Failed",
    icon: CircleAlert,
    badge: "bg-destructive text-destructive-foreground",
  },
} satisfies Record<InboxKind, KindLook>

/** The list filters: everything, or one group. */
const FILTERS = ["all", "needs", "working", "replies", "commitments"] as const

type Filter = (typeof FILTERS)[number]

const FILTER_KINDS: Record<Filter, readonly InboxKind[]> = {
  all: ["card", "limit", "routine", "working", "unread", "failed"],
  needs: ["card", "limit", "routine"],
  working: ["working"],
  replies: ["unread", "failed"],
  commitments: [],
}

const FILTER_LABEL: Record<Filter, string> = {
  all: "All",
  needs: "Needs you",
  working: "Working",
  replies: "Replies",
  commitments: "Commitments",
}

const isFilter = (value: string): value is Filter => FILTERS.some((filter) => filter === value)

/** Everything across the user's bots that needs them, is running, or finished while they were away. */
export function InboxPage() {
  const { userId } = useHubActions()
  const inbox = useQuery(hubQueries.inbox(userId))
  const desk = useQuery(hubQueries.desk(userId))
  const bots = useQuery(hubQueries.bots(userId))
  const commitments = useCommitments()
  const { filter } = inboxRoute.useSearch()
  const navigate = inboxRoute.useNavigate()
  const goTo = useNavigate()
  const now = useNow(60_000)
  const update = useInboxActions()
  const deskActions = useDeskActions()
  const answer = useCardAnswer()
  const listRef = useRef<HTMLDivElement>(null)

  const items = inbox.data ?? []
  const cards = (desk.data ?? []).filter((card) => isShowing(card, now))
  const tasks = cards.filter((card) => cardNeedsUser(card, now))
  const notes = cards.filter((card) => card.actions.length === 0)
  const shown = items.filter((item) => FILTER_KINDS[filter].includes(item.kind))
  const { asks, sections } = inboxSections(shown)
  const showDesk = filter === "all" || filter === "needs"
  const arrivals = useArrivals(
    cards.map((card) => card.id),
    desk.data !== undefined,
  )
  const botOf = (botId: number) => bots.data?.find((bot) => bot.id === botId)
  const ready = {
    inbox: inbox.data !== undefined && !inbox.isError,
    desk: desk.data !== undefined && !desk.isError,
    commitments: commitments.data !== undefined && !commitments.isError,
  }
  const hasError = inbox.isError || desk.isError || commitments.isError
  const failedSources = [
    inbox.isError ? "chats" : null,
    desk.isError ? "bot updates" : null,
    commitments.isError ? "commitments" : null,
  ].filter((source): source is string => source !== null)
  const failedText =
    failedSources.length > 1
      ? `${failedSources.slice(0, -1).join(", ")} and ${failedSources.at(-1) ?? ""}`
      : (failedSources[0] ?? "")

  const count = (which: Filter) => {
    const open = (commitments.data ?? []).filter((item) => item.status === "open")

    if (which === "commitments") return open.length

    const chats = items.filter((item) => FILTER_KINDS[which].includes(item.kind)).length

    if (which === "all") return chats + open.length + cards.length

    if (which === "needs") return chats + open.filter(needsUser).length + tasks.length

    return chats
  }

  const needCount = count("needs")
  const working = items.filter((item) => item.kind === "working").length
  const replies = items.filter((item) => item.kind === "unread" || item.kind === "failed").length
  let summary: ReactNode =
    needCount || working || replies ? (
      <Summary needs={needCount} working={working} replies={replies} />
    ) : null

  const pendingInbox = !inboxFilterReady("all", ready) && !hasError

  if (pendingInbox) summary = <Delayed>Loading inbox…</Delayed>

  const pending = (item: InboxEntry) =>
    update.isPending &&
    update.variables.entry.botId === item.botId &&
    update.variables.entry.threadId === item.threadId

  const asksShown = showDesk ? tasks.length + asks.length : asks.length
  const nothing = filter !== "commitments" && inboxFilterReady(filter, ready) && count(filter) === 0
  const showWelcome =
    filter === "all" &&
    bots.data?.some((bot) => bot.kind === "vector") &&
    !bots.data.some((bot) => bot.kind === "bot")

  useRovingFocus(listRef)

  function setFilter(next: Filter) {
    void navigate({ search: (previous) => ({ ...previous, filter: next }) })
  }

  function openChat(card: DeskCard) {
    void goTo({
      to: "/bots/$botId",
      params: { botId: card.botId },
      search: { thread: card.threadId },
    })
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageBody ref={listRef} className="grid gap-6">
        <PageHeader
          spaceAfter="grid"
          title="Inbox"
          description={summary}
          action={
            <SegmentedControl
              aria-label="Show"
              value={filter}
              className="h-auto max-w-full flex-wrap"
              onValueChange={(next) => isFilter(next) && setFilter(next)}
            >
              {FILTERS.map((option) => (
                <SegmentedControlItem key={option} value={option}>
                  {FILTER_LABEL[option]}
                  {inboxFilterReady(option, ready) && count(option) > 0 ? (
                    <span className="text-muted-foreground tabular-nums">{count(option)}</span>
                  ) : null}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          }
        />
        {hasError ? (
          <ErrorState
            message={`Couldn't load ${failedText}.`}
            className="py-0"
            onRetry={() => {
              if (inbox.isError) void inbox.refetch()

              if (desk.isError) void desk.refetch()

              if (commitments.isError) void commitments.refetch()
            }}
          />
        ) : null}
        {showWelcome ? <VectorWelcome /> : null}
        {asksShown > 0 ? (
          <section className="grid gap-2.5" aria-label="Needs you">
            <SectionHeading tone="warning" count={asksShown} title="Needs you" />
            {showDesk
              ? tasks.map((card) => (
                  <DeskTask
                    key={card.id}
                    card={card}
                    bot={botOf(card.botId)}
                    now={now}
                    desk={deskActions}
                    arrived={arrivals(card.id)}
                    onOpenChat={() => openChat(card)}
                  />
                ))
              : null}
            {asks.length > 0 ? (
              <SettingsCard tone="warning">
                <ul className="grid gap-px p-1">
                  {asks.map((item) => (
                    <InboxRow
                      key={`${item.kind}:${item.botId}:${item.threadId}:${item.at}:${item.card?.id ?? ""}`}
                      item={item}
                      now={now}
                      busy={pending(item)}
                      onAction={(action) => update.mutate({ entry: item, action })}
                    >
                      {item.card ? (
                        <CardAnswer
                          card={item.card}
                          busy={answer.isPending}
                          onAnswer={(input) => answer.mutate({ botId: item.botId, input })}
                        />
                      ) : null}
                    </InboxRow>
                  ))}
                </ul>
              </SettingsCard>
            ) : null}
          </section>
        ) : null}
        {filter === "all" && notes.length > 0 ? (
          <section className="grid gap-2.5" aria-label="From your bots">
            <SectionHeading count={notes.length} title="From your bots" />
            <SettingsCard>
              <div className="grid gap-px p-1">
                {notes.map((card) => (
                  <DeskNote
                    key={card.id}
                    card={card}
                    bot={botOf(card.botId)}
                    now={now}
                    desk={deskActions}
                    arrived={arrivals(card.id)}
                    onOpenChat={() => openChat(card)}
                  />
                ))}
              </div>
            </SettingsCard>
          </section>
        ) : null}
        {sections.map((section) => (
          <section key={section.title} className="grid gap-2.5" aria-label={section.title}>
            <SectionHeading count={section.items.length} title={section.title} />
            <SettingsCard>
              <ul className="grid gap-px p-1">
                {section.items.map((item) => (
                  <InboxRow
                    key={`${item.kind}:${item.botId}:${item.threadId}:${item.at}`}
                    item={item}
                    now={now}
                    busy={pending(item)}
                    onAction={(action) => update.mutate({ entry: item, action })}
                  />
                ))}
              </ul>
            </SettingsCard>
          </section>
        ))}
        {(filter === "all" || filter === "commitments" || filter === "needs") &&
        inboxSourceAvailable(commitments.data !== undefined, commitments.isError) ? (
          <Commitments view={filter} />
        ) : null}
        {nothing && !showWelcome ? <AllClear filter={filter} /> : null}
      </PageBody>
    </main>
  )
}

/**
 * One sentence under the title (inline, inside the header's paragraph): what waits, what runs,
 * what is new; or that all is quiet.
 */
function Summary({ needs, working, replies }: { needs: number; working: number; replies: number }) {
  const parts = [
    needs > 0
      ? { text: `${needs} need${needs === 1 ? "s" : ""} you`, tone: STATUS_TONE.warning.text }
      : null,
    working > 0 ? { text: `${working} working`, tone: STATUS_TONE.running.text } : null,
    replies > 0 ? { text: `${replies} new`, tone: "font-normal" } : null,
  ].filter((part) => part !== null)

  return (
    <span className="flex flex-wrap items-center gap-x-2">
      {parts.map((part, index) => (
        <span key={part.text} className="flex items-center gap-2">
          {index > 0 ? <span aria-hidden="true">·</span> : null}
          <span className={cn("font-medium", part.tone)}>{part.text}</span>
        </span>
      ))}
    </span>
  )
}

/** What an empty filter says: what this view holds and what fills it. */
interface ClearCopy {
  title: string
  description: string
}

const ALL_CLEAR = {
  all: {
    title: "You're all caught up",
    description: "Your bots will put things here as they find them.",
  },
  needs: {
    title: "Nothing needs you right now",
    description: "Your bots will put things here when they need you.",
  },
  working: {
    title: "No bots are working right now",
    description: "Working bots show up here.",
  },
  replies: {
    title: "No replies are waiting",
    description: "New replies show up here.",
  },
  commitments: {
    title: "No open commitments",
    description: "Ask a bot to keep track of something and it shows up here.",
  },
} satisfies Record<Filter, ClearCopy>

/** Nothing anywhere: a calm empty state, on the heading column. */
function AllClear({ filter }: { filter: Filter }) {
  const copy = ALL_CLEAR[filter]

  return (
    <div className="relative min-h-64 overflow-hidden">
      <AmbientBackground />
      <EmptyState title={copy.title} description={copy.description} className="relative py-2" />
    </div>
  )
}

/** One chat's row; `children` (a waiting card's answer) sits under it, aligned with the text. */
function InboxRow({
  item,
  now,
  busy,
  onAction,
  children,
}: {
  item: InboxEntry
  now: number
  busy: boolean
  onAction: (action: InboxAction) => void
  children?: ReactNode
}) {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))

  const ref = useRef<HTMLLIElement>(null)
  const active = useFocusWithin(ref)

  const bot = bots.data?.find((candidate) => candidate.id === item.botId)
  const kind = KIND[item.kind]
  const Icon = kind.icon
  const unread = item.kind === "unread"
  const later = snoozePresets(new Date(now))[0]?.until

  useHotkey("e", () => onAction({ type: "done" }), { enabled: active && !busy })
  useHotkey("p", () => onAction({ type: item.pinned ? "unpin" : "pin" }), {
    enabled: active && !busy,
  })
  useHotkey("s", () => later && onAction({ type: "snooze", until: later }), {
    enabled: active && !busy,
  })

  return (
    <li ref={ref} className="group/row">
      <div className="relative">
        <Link
          {...{ [ROVING_ITEM]: "" }}
          to="/bots/$botId"
          params={{ botId: item.botId }}
          search={{ thread: item.threadId }}
          className="group flex items-center gap-3 rounded-lg px-2 py-2 pr-28 transition-colors hover:bg-hover focus-visible:focus-ring-inset pointer-coarse:pr-20"
        >
          <span className="relative shrink-0">
            {bot ? <BotAvatar avatar={bot.avatar} size={32} /> : <span className="block size-8" />}
            <span
              title={kind.label}
              className={cn(
                "absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full ring-2 ring-app-content",
                kind.badge,
              )}
            >
              <Icon
                className={cn(
                  "size-2.5",
                  item.kind === "working" && "animate-spin motion-reduce:animate-none",
                )}
                aria-hidden="true"
              />
            </span>
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="flex min-w-0 items-baseline gap-2">
              <span
                title={item.threadTitle}
                className={cn("truncate text-md", unread ? "font-medium" : "font-normal")}
              >
                {item.threadTitle}
              </span>
              <span className="sr-only">{kind.label}</span>
            </span>
            <span className="truncate text-xs text-muted-foreground">
              <span className="text-foreground">{bot?.name ?? "A bot"}</span> ·{" "}
              {plainText(item.text)}
            </span>
          </span>
          {/* On touch the actions sit on their own line, so the time stays readable. */}
          <span className="absolute right-2 flex items-center gap-2 transition-opacity group-focus-within/row:opacity-0 group-hover/row:opacity-0 pointer-coarse:opacity-100!">
            {item.pinned ? (
              <>
                <Pin className="size-3 text-muted-foreground" aria-hidden="true" />
                <span className="sr-only">Pinned</span>
              </>
            ) : null}
            {unread ? <StatusDot tone="info" className="size-2" /> : null}
            <time
              dateTime={new Date(item.at).toISOString()}
              className="text-2xs text-muted-foreground tabular-nums"
            >
              {ago(item.at, now)}
            </time>
            <ChevronRight
              className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:hidden"
              aria-hidden="true"
            />
          </span>
        </Link>
        <RowActions item={item} now={now} busy={busy} onAction={onAction} />
      </div>
      {children ? <div className="pr-2 pb-2 pl-13">{children}</div> : null}
    </li>
  )
}

/**
 * Pin, snooze and done for one row's chat, shown on hover or focus. On touch they are always
 * shown, on a line of their own under the row, so they never cover its time.
 */
function RowActions({
  item,
  now,
  busy,
  onAction,
}: {
  item: InboxEntry
  now: number
  busy: boolean
  onAction: (action: InboxAction) => void
}) {
  return (
    <div className="absolute inset-y-0 right-2 flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:static pointer-coarse:justify-end pointer-coarse:gap-2 pointer-coarse:pb-1 pointer-coarse:opacity-100">
      <IconButton
        label={item.pinned ? "Unpin" : "Pin to top"}
        description="Shortcut: P"
        size="xs"
        disabled={busy}
        onClick={() => onAction({ type: item.pinned ? "unpin" : "pin" })}
      >
        {item.pinned ? <PinOff /> : <Pin />}
      </IconButton>
      <DropdownMenu>
        <IconTooltip label="Snooze" description="Shortcut: S">
          <DropdownMenuTrigger
            render={
              <Button disabled={busy} variant="ghost" size="icon-xs" className="rounded-md" />
            }
          >
            <AlarmClock aria-hidden="true" />
          </DropdownMenuTrigger>
        </IconTooltip>
        <DropdownMenuContent align="end" className="w-60">
          {snoozePresets(new Date(now)).map((preset) => (
            <DropdownMenuItem
              key={preset.id}
              onSelect={() => onAction({ type: "snooze", until: preset.until })}
            >
              {preset.label}
              <DropdownMenuShortcut className="tracking-normal">
                {wakeTime(preset.until)}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <IconButton
        label="Done"
        description="Hides it until something new happens. Shortcut: E"
        size="xs"
        disabled={busy}
        onClick={() => onAction({ type: "done" })}
      >
        <Check />
      </IconButton>
    </div>
  )
}
