import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { useNavigate } from "@tanstack/react-router"
import { ChevronsUpDown, MessageSquare, MessageSquarePlus, Pencil, Trash2 } from "lucide-react"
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
        <span className="truncate">{titleOf(current)}</span>
        <ChevronsUpDown className="size-3 shrink-0 opacity-60" aria-hidden="true" />
      </Button>
      <CommandDialog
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

  return (
    <Command>
      <CommandInput placeholder={`Search ${bot.name}'s chats…`} />
      <CommandList>
        <CommandEmpty>No chat matches.</CommandEmpty>
        <CommandGroup>
          <CommandItem value="new chat" onSelect={() => void newChat()}>
            <MessageSquarePlus aria-hidden="true" />
            New chat
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Chats">
          {chats.threads?.map((thread) => (
            <CommandItem
              key={thread.id}
              value={`${titleOf(thread)} ${thread.id}`}
              onSelect={() => void open(thread.id)}
              className="group"
              data-current={thread.id === currentId}
            >
              <MessageSquare aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{titleOf(thread)}</span>
              {attention.has(thread.id) && thread.id !== currentId ? (
                <span className="size-2 shrink-0 rounded-full bg-info" title="New">
                  <span className="sr-only">New</span>
                </span>
              ) : null}
              {thread.id === currentId ? (
                <span className="text-2xs text-muted-foreground">Open</span>
              ) : null}
              <span className="text-2xs text-muted-foreground group-hover:hidden group-data-[selected=true]:hidden">
                {ago(thread.lastAt, now)}
              </span>
              <span className="hidden items-center gap-0.5 group-hover:flex group-data-[selected=true]:flex">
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
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}
