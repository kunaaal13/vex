import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { Link, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { MessageSquarePlus, Pencil, Trash2 } from "lucide-react"

import type { BotThreads } from "@/shared/api/bot-threads"
import { useHub } from "@/shared/api/hub"
import { useNow } from "@/shared/lib/use-now"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

/** Rows are highlighted by the resolved chat, not the URL: `/bots/1` with no `?thread=` still marks one. */
const ACTIVE_OPTIONS = { includeSearch: true }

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

function useNewChat(bot: Bot, chats: BotThreads) {
  const navigate = useNavigate()

  return async () => {
    const thread = await chats.create()

    await navigate({ to: "/bots/$botId", params: { botId: bot.id }, search: { thread: thread.id } })
  }
}

/** The bot's chats, newest activity first, with New chat at the top. Wide screens only. */
export function ThreadList({
  bot,
  chats,
  currentId,
}: {
  bot: Bot
  chats: BotThreads
  currentId: number | null
}) {
  const alert = useAlert()
  const newChat = useNewChat(bot, chats)
  const now = useNow(60_000)
  const { state } = useHub()
  const attention = new Set(
    state.inbox
      .filter((item) => item.botId === bot.id && item.kind !== "working")
      .map((item) => item.threadId),
  )

  async function onRename(thread: ThreadSummary) {
    const title = await alert.prompt({
      title: "Rename chat",
      label: "Name",
      defaultValue: titleOf(thread),
      confirmLabel: "Rename",
    })

    if (title) await chats.rename(thread.id, title)
  }

  async function onArchive(thread: ThreadSummary) {
    const remove = await alert.confirm({
      title: `Delete “${titleOf(thread)}”?`,
      description: "It disappears from the list.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    await chats.archive(thread.id)
  }

  return (
    <aside className="hidden w-60 shrink-0 flex-col border-r lg:flex" aria-label="Chats">
      <div className="p-2">
        <Button variant="outline" className="w-full justify-start" onClick={() => void newChat()}>
          <MessageSquarePlus aria-hidden="true" /> New chat
        </Button>
      </div>
      <nav className="relative flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        {chats.threads?.map((thread) => (
          <div key={thread.id} className="group relative">
            <Link
              to="/bots/$botId"
              params={{ botId: bot.id }}
              search={{ thread: thread.id }}
              className={cn(
                "flex items-center gap-2 rounded-md px-2 py-1.5 pr-14 text-sm transition-colors hover:bg-accent hover:text-foreground",
                thread.id === currentId ? "bg-accent text-foreground" : "text-muted-foreground",
              )}
              activeOptions={ACTIVE_OPTIONS}
            >
              <span className="min-w-0 flex-1 truncate">{titleOf(thread)}</span>
              {attention.has(thread.id) && thread.id !== currentId ? (
                <span className="size-2 shrink-0 rounded-full bg-sky-500" title="New">
                  <span className="sr-only">New</span>
                </span>
              ) : null}
              <span className="shrink-0 text-[11px] text-muted-foreground group-hover:hidden">
                {ago(thread.lastAt, now)}
              </span>
            </Link>
            <span className="absolute top-1/2 right-1 hidden -translate-y-1/2 gap-0.5 group-hover:flex group-focus-within:flex">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Rename ${titleOf(thread)}`}
                onClick={() => void onRename(thread)}
              >
                <Pencil aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Delete ${titleOf(thread)}`}
                onClick={() => void onArchive(thread)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </span>
          </div>
        ))}
      </nav>
    </aside>
  )
}

/** The same chats as a dropdown, for narrow screens where the list is hidden. */
export function ThreadPicker({
  bot,
  chats,
  currentId,
}: {
  bot: Bot
  chats: BotThreads
  currentId: number
}) {
  const navigate = useNavigate()
  const newChat = useNewChat(bot, chats)

  return (
    <div className="flex items-center gap-1 lg:hidden">
      <Select
        value={String(currentId)}
        onValueChange={(value) =>
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { thread: Number(value) },
          })
        }
      >
        <SelectTrigger size="sm" aria-label="Chat" className="max-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {chats.threads?.map((thread) => (
            <SelectItem key={thread.id} value={String(thread.id)}>
              {titleOf(thread)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={() => void newChat()}>
        <MessageSquarePlus aria-hidden="true" />
      </Button>
    </div>
  )
}
