import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { useState } from "react"

import type { BotThreads } from "@/shared/api/bot-threads"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { useNow } from "@/shared/hooks/use-now"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { ChevronsUpDown, MoreHorizontal, Pencil, Plus, SquarePen, Trash2 } from "@/shared/ui/icons"
import { toast } from "@/shared/ui/toast"
import { IconTooltip } from "@/shared/ui/tooltip"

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

/**
 * Chats Kriyabot opens itself, named "<Kind> · <name>": a tag instead of the prefix. A side chat
 * (`/btw`) is tagged too.
 */
type ChatKind = "MCP" | "Room" | "Routine" | "Side chat"

const KIND_PREFIX = /^(MCP|Room|Routine) · (.+)$/

/** A chat title split into its kind tag (null for an ordinary chat) and the name shown. */
interface ThreadTitle {
  kind: ChatKind | null
  title: string
}

function describeThread(thread: ThreadSummary): ThreadTitle {
  const title = titleOf(thread)

  if (thread.side) return { kind: "Side chat", title }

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

/** Row actions must not also select the row: cmdk selects on click and on Enter. */
const keep = (event: { stopPropagation: () => void }) => event.stopPropagation()

/** A chat row's ⋯ menu (rename, delete), shown on hover, on the selected row and while open. */
function ThreadMenu({
  title,
  onRename,
  onDelete,
}: {
  title: string
  onRename: () => void
  onDelete: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More for ${title}`}
        onClick={keep}
        onPointerDown={keep}
        onKeyDown={keep}
        className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-0 transition-[opacity,background-color] duration-150 outline-none group-hover:opacity-100 group-data-[selected=true]:opacity-100 hover:bg-foreground/8 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-foreground/8 data-popup-open:text-foreground data-popup-open:opacity-100"
      >
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-36" onClick={keep}>
        <DropdownMenuItem onSelect={onRename}>
          <Pencil aria-hidden="true" />
          Rename…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 aria-hidden="true" />
          Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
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

  const currentTitle = describeThread(current)

  useHotkey("mod+j", () => setOpen((value) => !value))

  return (
    <>
      <IconTooltip label="Switch chat (⌘J)" side="bottom">
        <Button
          variant="ghost"
          size="sm"
          className="max-w-[min(28rem,50vw)] min-w-0 justify-start gap-1 px-1.5 font-normal text-muted-foreground hover:text-foreground"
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
      </IconTooltip>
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
    <Button
      variant="outline"
      size="sm"
      className="h-7 gap-1 rounded-full px-2.5 max-sm:w-7 max-sm:px-0"
      aria-label="New chat"
      onClick={() => void newChat()}
    >
      <Plus aria-hidden="true" />
      <span className="max-sm:hidden">New chat</span>
    </Button>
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
  const { userId } = useHubActions()
  const inbox = useQuery(hubQueries.inbox(userId))

  const attention = new Set(
    (inbox.data ?? []).flatMap((item) =>
      item.botId === bot.id && item.kind !== "working" ? [item.threadId] : [],
    ),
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

    if (thread.project?.environment !== "worktree") return

    const removeTree = await alert.confirm({
      title: "Remove its worktree too?",
      description: `The chat's folder in the project goes. Its branch${thread.project.branch ? `, ${thread.project.branch},` : ""} is deleted too if it was merged; otherwise it stays.`,
      confirmLabel: "Remove worktree",
      cancelLabel: "Keep it",
    })

    if (!removeTree) return

    toast.promise(chats.removeWorktree(thread.id), {
      loading: "Removing the worktree…",
      success: (removed) =>
        removed.branchDeleted
          ? "Worktree and branch removed"
          : "Worktree removed; its branch stays (not merged)",
      error: (cause: unknown) => ({
        message: "Could not remove the worktree",
        description: errorMessage(cause, "Try again."),
      }),
    })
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
              const { kind, title } = describeThread(thread)
              const current = thread.id === currentId
              const unread = attention.has(thread.id) && !current

              return (
                <CommandItem
                  key={thread.id}
                  value={`${titleOf(thread)} ${thread.id}`}
                  onSelect={() => void open(thread.id)}
                  check={false}
                  className="group h-9 gap-2 ps-3 pe-1.5"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className={cn("truncate", current && "font-medium")}>{title}</span>
                    {unread ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-info" aria-label="New" />
                    ) : null}
                  </span>
                  {kind ? (
                    <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-3xs text-muted-foreground">
                      {kind}
                    </span>
                  ) : null}
                  {/* The time never moves; the menu sits in its own slot after it. */}
                  <span
                    className={cn(
                      "w-12 shrink-0 text-right text-2xs tabular-nums",
                      current ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {current ? "Current" : ago(thread.lastAt, now)}
                  </span>
                  <ThreadMenu
                    title={titleOf(thread)}
                    onRename={() => void rename(thread)}
                    onDelete={() => void remove(thread)}
                  />
                </CommandItem>
              )
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )
}
