import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { cn } from "cn"
import { useState } from "react"

import type { BotThreads } from "@/entities/thread"
import { ChatMenu, useChatActions } from "@/features/chat-actions"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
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
import { SquarePen } from "@/shared/ui/icons"
import { StatusDot } from "@/shared/ui/status-chip"

import { describeThread, groupByAge, titleOf } from "../model/thread-groups"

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

/**
 * The bot's chats in a dialog: search, open, start, rename or delete one. Loaded when the switcher
 * first opens, so the command list stays off the chat's first paint.
 */
export function ChatSwitcherDialog({
  bot,
  chats,
  currentId,
  open,
  onOpenChange,
}: {
  bot: Bot
  chats: BotThreads
  currentId: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <CommandDialog
      className="max-h-[min(34rem,72svh)]"
      open={open}
      onOpenChange={onOpenChange}
      title={`${bot.name}'s chats`}
      description="Open, start, rename or delete a chat."
    >
      {/* Stays mounted while the dialog closes, so the panel fades out whole. */}
      <ChatList bot={bot} chats={chats} currentId={currentId} onDone={() => onOpenChange(false)} />
    </CommandDialog>
  )
}

/** What a rename or delete needs to know about a chat. */
const refOf = (thread: ThreadSummary) => ({
  threadId: thread.id,
  title: titleOf(thread),
  worktree: thread.project?.environment === "worktree",
  branch: thread.project?.branch ?? null,
})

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
  const actions = useChatActions(bot.id)
  const now = useNow(60_000)
  const { userId } = useHubActions()
  const inbox = useQuery(hubQueries.inbox(userId))
  const [query, setQuery] = useState("")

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

  /** What the shared rename and delete need from a row's chat. */
  const groups = groupByAge(chats.threads ?? [], now)

  return (
    <Command className="min-h-0 flex-1">
      <div className="relative shrink-0">
        <CommandInput
          placeholder={`Search ${bot.name}'s chats…`}
          className="pr-28"
          value={query}
          onValueChange={setQuery}
        />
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
      <CommandList label="Chats" className="max-h-none min-h-0 flex-1">
        <CommandEmpty>No chats match “{query.trim()}”.</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup key={group.title} heading={group.title}>
            {group.threads.map((thread) => {
              const { kind, title } = describeThread(thread)
              const current = thread.id === currentId
              const unread = attention.has(thread.id) && !current

              // The ⋯ menu sits beside the option, not inside it: an option holds no controls.
              // cmdk unmounts a filtered-out item, and the row hides with it.
              return (
                <div key={thread.id} className="group relative [&:not(:has([cmdk-item]))]:hidden">
                  <CommandItem
                    value={`${titleOf(thread)} ${thread.id}`}
                    onSelect={() => void open(thread.id)}
                    check={false}
                    className="grid h-9 grid-cols-[minmax(0,1fr)_4.5rem_3rem] gap-2 ps-3 pe-9"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={cn("truncate", current && "font-medium")}>{title}</span>
                      {unread ? <StatusDot tone="info" label="New" /> : null}
                    </span>
                    {/* Fixed columns, so badges and times line up from row to row. */}
                    <span className="flex justify-end">
                      {kind ? (
                        <span className="truncate rounded-md bg-secondary px-1.5 py-0.5 text-2xs text-muted-foreground">
                          {kind}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={cn(
                        "text-right text-2xs tabular-nums",
                        current ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {current ? "Current" : ago(thread.lastAt, now)}
                    </span>
                  </CommandItem>
                  <ChatMenu
                    title={titleOf(thread)}
                    onRename={() => void actions.rename(refOf(thread))}
                    onDelete={() => void actions.remove(refOf(thread))}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 group-has-[[data-selected=true]]:opacity-100"
                  />
                </div>
              )
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )
}
