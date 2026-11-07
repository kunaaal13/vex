import { groupInbox } from "@kriyabot/chat/inbox"
import type { InboxItem, InboxKind } from "@kriyabot/protocol/inbox"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import {
  ChevronRight,
  CircleAlert,
  Clock,
  Inbox,
  Loader2,
  type LucideIcon,
  MessageSquareText,
  ShieldQuestion,
  TriangleAlert,
} from "lucide-react"
import { useState } from "react"

import { useHub } from "@/shared/api/hub"
import { useNow } from "@/shared/hooks/use-now"
import { KartaWelcome } from "@/shared/ui/ask-karta"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"

/** Each kind's word, glyph and colour; the badge on the bot's face carries it in the list. */
const KIND: Record<InboxKind, { label: string; icon: LucideIcon; badge: string }> = {
  card: { label: "Waiting for your OK", icon: ShieldQuestion, badge: "bg-warning text-black" },
  limit: { label: "Usage limit", icon: Clock, badge: "bg-warning text-black" },
  routine: { label: "Routine paused", icon: TriangleAlert, badge: "bg-warning text-black" },
  working: { label: "Working", icon: Loader2, badge: "bg-success text-black" },
  unread: { label: "New reply", icon: MessageSquareText, badge: "bg-info text-white" },
  failed: { label: "Failed", icon: CircleAlert, badge: "bg-destructive text-white" },
}

/** The list filters: everything, or one group. */
const FILTERS = ["all", "needs", "working", "replies"] as const

type Filter = (typeof FILTERS)[number]

const FILTER_KINDS: Record<Filter, readonly InboxKind[]> = {
  all: ["card", "limit", "routine", "working", "unread", "failed"],
  needs: ["card", "limit", "routine"],
  working: ["working"],
  replies: ["unread", "failed"],
}

const FILTER_LABEL: Record<Filter, string> = {
  all: "All",
  needs: "Needs you",
  working: "Working",
  replies: "Replies",
}

const isFilter = (value: string): value is Filter => FILTERS.some((filter) => filter === value)

/** "now", "4m", "3h", "2d": how long ago, short enough for a row. */
function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))

  if (minutes < 1) return "now"

  if (minutes < 60) return `${minutes}m`

  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`

  return `${Math.round(minutes / (24 * 60))}d`
}

/** Everything across the user's bots that needs them, is running, or finished while they were away. */
export function InboxPage() {
  const { state } = useHub()
  const now = useNow(60_000)
  const [filter, setFilter] = useState<Filter>("all")
  const items = state.inbox
  const count = (which: Filter) =>
    items.filter((item) => FILTER_KINDS[which].includes(item.kind)).length
  const shown = items.filter((item) => FILTER_KINDS[filter].includes(item.kind))
  const sections = groupInbox(shown)

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-3xl gap-5 p-4 sm:p-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            Inbox
            {count("needs") > 0 ? (
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning tabular-nums">
                {count("needs")} need you
              </span>
            ) : null}
          </h1>
          <SegmentedControl
            aria-label="Show"
            value={filter}
            onValueChange={(next) => isFilter(next) && setFilter(next)}
          >
            {FILTERS.map((option) => (
              <SegmentedControlItem key={option} value={option}>
                {FILTER_LABEL[option]}
                <span className="text-muted-foreground tabular-nums">{count(option)}</span>
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </header>
        <KartaWelcome />
        {sections.length === 0 ? (
          <div className="grid place-items-center gap-2 rounded-xl border border-dashed border-border px-4 py-16 text-center">
            <Inbox className="size-5 text-muted-foreground" aria-hidden="true" />
            <p className="text-md font-medium">All clear</p>
            <p className="text-md text-muted-foreground">
              Nothing needs you, and no replies are waiting.
            </p>
          </div>
        ) : null}
        {sections.map((section) => (
          <section key={section.title} className="grid gap-1" aria-label={section.title}>
            <h2 className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
              {section.title}
              <span className="tabular-nums opacity-70">{section.items.length}</span>
            </h2>
            <ul className="grid gap-px">
              {section.items.map((item) => (
                <InboxRow
                  key={`${item.kind}:${item.botId}:${item.threadId}:${item.at}`}
                  item={item}
                  now={now}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  )
}

function InboxRow({ item, now }: { item: InboxItem; now: number }) {
  const { state } = useHub()
  const bot = state.bots?.find((candidate) => candidate.id === item.botId)
  const kind = KIND[item.kind]
  const Icon = kind.icon
  const unread = item.kind === "unread"

  return (
    <li>
      <Link
        to="/bots/$botId"
        params={{ botId: item.botId }}
        search={{ thread: item.threadId }}
        className="group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none"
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
              className={cn("size-2.5", item.kind === "working" && "animate-spin")}
              aria-hidden="true"
            />
          </span>
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className={cn("truncate text-md", unread ? "font-semibold" : "font-medium")}>
              {item.threadTitle}
            </span>
            <span className="sr-only">{kind.label}</span>
          </span>
          <span className="truncate text-xs text-muted-foreground">
            <span className="text-foreground/80">{bot?.name ?? "A bot"}</span> · {item.text}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {unread ? <span className="size-2 rounded-full bg-info" aria-hidden="true" /> : null}
          <time
            dateTime={new Date(item.at).toISOString()}
            className="text-2xs text-muted-foreground tabular-nums"
          >
            {ago(item.at, now)}
          </time>
          <ChevronRight
            className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
            aria-hidden="true"
          />
        </span>
      </Link>
    </li>
  )
}
