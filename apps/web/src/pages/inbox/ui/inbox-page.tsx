import { groupInbox } from "@kriyabot/chat/inbox"
import { snoozePresets } from "@kriyabot/chat/inbox-lifecycle"
import type { InboxAction, InboxEntry, InboxKind } from "@kriyabot/protocol/inbox"
import { errorMessage } from "@kriyabot/shared/errors"
import { useMutation, useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { cn } from "cn"
import {
  AlarmClock,
  Check,
  ChevronRight,
  CircleAlert,
  Clock,
  Inbox,
  Loader2,
  type LucideIcon,
  MessageSquareText,
  Pin,
  PinOff,
  ShieldQuestion,
  TriangleAlert,
} from "lucide-react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
import { KartaWelcome } from "@/shared/ui/ask-karta"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { toast } from "@/shared/ui/toast"

import { Commitments } from "./commitments"

/** How long the Undo toast after pin, snooze or done stays up. */
const UNDO_MS = 5000

const inboxRoute = getRouteApi("/_authed/inbox")

/** "Sat 8:00 AM": when a snooze ends, in the user's locale. */
const wakeTime = (at: number) =>
  new Date(at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })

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
  commitments: "Tracking",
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
  const { userId } = useHubActions()

  const inbox = useQuery(hubQueries.inbox(userId))

  const commitments = useQuery(hubQueries.commitments(userId))

  const state = { inbox: inbox.data ?? [], commitments: commitments.data }

  const now = useNow(60_000)

  const { filter } = inboxRoute.useSearch()

  const navigate = inboxRoute.useNavigate()

  const setFilter = (next: Filter) =>
    void navigate({ search: (previous) => ({ ...previous, filter: next }) })

  const items = state.inbox

  const count = (which: Filter) => {
    const tracked = state.commitments ?? []

    if (which === "commitments") return tracked.filter((item) => item.status === "open").length

    const chats = items.filter((item) => FILTER_KINDS[which].includes(item.kind)).length

    if (which === "all") return chats + tracked.filter((item) => item.status === "open").length

    if (which === "needs") {
      return (
        chats + tracked.filter((item) => item.status === "open" && item.waitingOn === "user").length
      )
    }

    return chats
  }

  const shown = items.filter((item) => FILTER_KINDS[filter].includes(item.kind))

  const sections = groupInbox(shown)

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-3xl gap-5 p-4 sm:p-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 font-display text-[22px] leading-tight font-semibold tracking-[-0.02em]">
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
        {filter === "all" || filter === "commitments" || filter === "needs" ? (
          <Commitments view={filter} />
        ) : null}
        {filter !== "commitments" && count(filter) === 0 ? (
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

/** What the Undo toast says after each action. */
function actionTitle(action: InboxAction): string {
  if (action.type === "pin") return "Pinned"

  if (action.type === "unpin") return "Unpinned"

  if (action.type === "snooze") return `Snoozed until ${wakeTime(action.until)}`

  return "Marked done"
}

function InboxRow({ item, now }: { item: InboxEntry; now: number }) {
  const { userId } = useHubActions()

  const bots = useQuery(hubQueries.bots(userId))

  const bot = bots.data?.find((candidate) => candidate.id === item.botId)

  const kind = KIND[item.kind]

  const Icon = kind.icon

  const unread = item.kind === "unread"

  return (
    <li className="group/row relative">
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
        <span className="flex shrink-0 items-center gap-2 transition-opacity group-focus-within/row:opacity-0 group-hover/row:opacity-0 pointer-coarse:opacity-0">
          {item.pinned ? (
            <Pin className="size-3 text-muted-foreground" aria-label="Pinned" />
          ) : null}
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
      <RowActions item={item} now={now} />
    </li>
  )
}

/**
 * Pin, snooze and done for one row's chat, shown on hover or focus (always on touch). Each
 * action offers Undo in a toast, which puts the chat's previous state back.
 */
function RowActions({ item, now }: { item: InboxEntry; now: number }) {
  const { actions } = useHubActions()

  const chat = { botId: item.botId, threadId: item.threadId }

  const update = useMutation({
    mutationFn: (action: InboxAction) => {
      const pending = actions.updateInboxThread({ ...chat, action })

      toast.promise(pending, {
        loading: "Updating inbox…",
        success: (previous) => ({
          message: actionTitle(action),
          description: item.threadTitle,
          duration: UNDO_MS,
          action: {
            label: "Undo",
            onClick: () => {
              toast.promise(actions.restoreInboxThread({ ...chat, state: previous }), {
                loading: "Restoring inbox…",
                success: "Inbox restored",
                error: "Could not undo. Try again.",
              })
            },
          },
        }),
        error: (cause: unknown) => errorMessage(cause, "That did not work. Try again."),
      })

      return pending
    },
  })

  const act = (action: InboxAction) => update.mutate(action)

  return (
    <div className="absolute inset-y-0 right-2 flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={item.pinned ? "Unpin" : "Pin to top"}
        title={item.pinned ? "Unpin" : "Pin to top"}
        disabled={update.isPending}
        onClick={() => act({ type: item.pinned ? "unpin" : "pin" })}
      >
        {item.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              disabled={update.isPending}
              variant="ghost"
              size="icon-xs"
              aria-label="Snooze"
              title="Snooze"
            />
          }
        >
          <AlarmClock aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {snoozePresets(new Date(now)).map((preset) => (
            <DropdownMenuItem
              key={preset.id}
              onSelect={() => act({ type: "snooze", until: preset.until })}
            >
              {preset.label}
              <DropdownMenuShortcut className="tracking-normal">
                {wakeTime(preset.until)}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Done"
        title="Done: hide until something new happens"
        disabled={update.isPending}
        onClick={() => act({ type: "done" })}
      >
        <Check aria-hidden="true" />
      </Button>
    </div>
  )
}
