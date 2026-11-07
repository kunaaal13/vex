import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { Check, ChevronsUpDown, MessageSquarePlus, Pencil, SquarePen, Trash2 } from "lucide-react"
import { type MouseEvent, useEffect, useState } from "react"

import type { BotThreads } from "@/shared/api/bot-threads"
import { useHub } from "@/shared/api/hub"
import { useNow } from "@/shared/lib/use-now"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/ui/command"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

/** "3m", "2h", "Tue", "12 Oct": short enough for a list row. */
function ago(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000)

  if (minutes < 1) return "now"

  if (minutes < 60) return `${minutes}m`

  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`

  const date = new Date(at)

  return minutes < 7 * 24 * 60
    ? date.toLocaleDateString(undefined, { weekday: "short" })
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short" })
}

const titleOf = (thread: ThreadSummary) => thread.title ?? "New chat"

/** Chats Kriyabot opens itself, named "<Kind> · <name>": a tag instead of the prefix. */
type ChatKind = "MCP" | "Room" | "Routine"

const KIND_PREFIX = /^(MCP|Room|Routine) · (.+)$/

function describeThread(title: string): { kind: ChatKind | null; title: string } {
  const match = KIND_PREFIX.exec(title)
  const kind = match?.[1]
  const name = match?.[2]

  if (!name || (kind !== "MCP" && kind !== "Room" && kind !== "Routine")) {
    return { kind: null, title }
  }

  return { kind, title: name }
}

const DAY = 24 * 60 * 60 * 1000

/** Chats grouped by their last activity: Today, Yesterday, This week, Older (empty groups left out). */
function groupByAge(threads: readonly ThreadSummary[], now: number) {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  const buckets: { title: string; from: number; threads: ThreadSummary[] }[] = [
    { title: "Today", from: startOfToday, threads: [] },
    { title: "Yesterday", from: startOfToday - DAY, threads: [] },
    { title: "This week", from: startOfToday - 7 * DAY, threads: [] },
    { title: "Older", from: Number.NEGATIVE_INFINITY, threads: [] },
  ]

  for (const thread of threads) {
    buckets.find((bucket) => thread.lastAt >= bucket.from)?.threads.push(thread)
  }

  return buckets.filter((bucket) => bucket.threads.length > 0)
}

/** Row actions must not also select the row (cmdk selects on click). */
const stop = (event: MouseEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * The open chat's title in the header; opens the bot's chats in a dialog (search, new chat,
 * rename, delete). ⌘J / Ctrl+J opens it too.
 */
export function ChatSwitcher({
  bot,
  chats,
  current,
}: {
  bot: Bot
  chats: BotThreads
  current: ThreadSummary
}) {
  const [open, setOpen] = useState(false)
  const currentTitle = describeThread(titleOf(current))

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "j" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setOpen((value) => !value)
      }
    }

    document.addEventListener("keydown", onKey)

    return () => document.removeEventListener("keydown", onKey)
  }, [])

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="max-w-[min(28rem,50vw)] min-w-0 justify-start gap-1 px-1.5 font-normal text-muted-foreground hover:text-foreground"
        title="Switch chat (⌘J)"
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{currentTitle.title}</span>
        {currentTitle.kind ? (
          <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-3xs">
            {currentTitle.kind}
          </span>
        ) : null}
        <ChevronsUpDown className="size-3 shrink-0 opacity-60" aria-hidden="true" />
      </Button>
      <CommandDialog
        className="max-h-[min(34rem,72svh)]"
        open={open}
        onOpenChange={setOpen}
        title={`${bot.name}'s chats`}
        description="Open, start, rename or delete a chat."
      >
        {open ? (
          <ChatList bot={bot} chats={chats} currentId={current.id} onDone={() => setOpen(false)} />
        ) : null}
      </CommandDialog>
    </>
  )
}

/** Starts a fresh chat with the bot and opens it. */
export function NewChatButton({ bot, chats }: { bot: Bot; chats: BotThreads }) {
  const navigate = useNavigate()

  async function newChat() {
    const thread = await chats.create()

    await navigate({ to: "/bots/$botId", params: { botId: bot.id }, search: { thread: thread.id } })
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label="New chat"
            onClick={() => void newChat()}
          />
        }
      >
        <MessageSquarePlus aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent>New chat</TooltipContent>
    </Tooltip>
  )
}

function ChatList({
  bot,
  chats,
  currentId,
  onDone,
}: {
  bot: Bot
  chats: BotThreads
  currentId: number
  onDone: () => void
}) {
  const navigate = useNavigate()
  const alert = useAlert()
  const now = useNow(60_000)
  const { state } = useHub()
  const attention = new Set(
    state.inbox
      .filter((item) => item.botId === bot.id && item.kind !== "working")
      .map((item) => item.threadId),
  )

  async function open(threadId: number) {
    onDone()
    await navigate({ to: "/bots/$botId", params: { botId: bot.id }, search: { thread: threadId } })
  }

  async function newChat() {
    const thread = await chats.create()

    await open(thread.id)
  }

  async function rename(thread: ThreadSummary) {
    const title = await alert.prompt({
      title: "Rename chat",
      label: "Name",
      defaultValue: titleOf(thread),
      confirmLabel: "Rename",
    })

    if (title) await chats.rename(thread.id, title)
  }

  async function remove(thread: ThreadSummary) {
    const confirmed = await alert.confirm({
      title: `Delete “${titleOf(thread)}”?`,
      description: "It disappears from the list.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!confirmed) return

    await chats.archive(thread.id)
  }

  const groups = groupByAge(chats.threads ?? [], now)

  return (
    <Command className="min-h-0 flex-1">
      <div className="relative shrink-0">
        <CommandInput placeholder={`Search ${bot.name}'s chats…`} className="pr-28" />
        <Button
          variant="ghost"
          size="sm"
          className="absolute top-1/2 right-2 h-7 -translate-y-1/2 gap-1.5 text-muted-foreground hover:text-foreground"
          onClick={() => void newChat()}
        >
          <SquarePen aria-hidden="true" />
          New chat
        </Button>
      </div>
      <CommandList className="max-h-none min-h-0 flex-1">
        <CommandEmpty>No chat matches.</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup key={group.title} heading={group.title}>
            {group.threads.map((thread) => {
              const { kind, title } = describeThread(titleOf(thread))
              const current = thread.id === currentId
              const unread = attention.has(thread.id) && !current

              return (
                <CommandItem
                  key={thread.id}
                  value={`${titleOf(thread)} ${thread.id}`}
                  onSelect={() => void open(thread.id)}
                  className="group h-9 gap-2.5 px-3"
                  data-current={current}
                >
                  <span className={cn("min-w-0 flex-1 truncate", current && "font-medium")}>
                    {title}
                  </span>
                  {kind ? (
                    <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-3xs text-muted-foreground">
                      {kind}
                    </span>
                  ) : null}
                  {unread ? <span className="sr-only">New</span> : null}
                  {/* A fixed right column, so every row's time and check line up; actions
                      take its place on hover instead of pushing the row around. */}
                  <span className="relative flex w-14 shrink-0 items-center justify-end gap-1.5">
                    {unread ? (
                      <span className="size-1.5 rounded-full bg-info group-hover:invisible group-data-[selected=true]:invisible" />
                    ) : null}
                    <span className="text-2xs text-muted-foreground tabular-nums group-hover:invisible group-data-[selected=true]:invisible">
                      {ago(thread.lastAt, now)}
                    </span>
                    <span
                      className="grid size-3.5 place-items-center group-hover:invisible group-data-[selected=true]:invisible"
                      aria-hidden={!current}
                    >
                      {current ? <Check className="size-3.5" aria-label="Open now" /> : null}
                    </span>
                    <span className="absolute inset-y-0 right-0 hidden items-center gap-0.5 group-hover:flex group-data-[selected=true]:flex">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Rename ${titleOf(thread)}`}
                        onPointerDown={stop}
                        onClick={(event) => {
                          stop(event)
                          void rename(thread)
                        }}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="hover:text-destructive"
                        aria-label={`Delete ${titleOf(thread)}`}
                        onPointerDown={stop}
                        onClick={(event) => {
                          stop(event)
                          void remove(thread)
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </span>
                  </span>
                </CommandItem>
              )
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )
}
